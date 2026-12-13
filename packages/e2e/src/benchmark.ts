import assert from 'node:assert/strict';
import { cpus, release } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';

import { chromium } from '@playwright/test';
import type { Browser } from '@playwright/test';

import { startBackend } from './backend.ts';
import type { Backend } from './backend.ts';

declare global {
  interface Window {
    sample: {
      start: number;
      last: number;
      updates: number[];
      tasks: number[];
      maxRows: number;
    };
  }
}

async function reader(browser: Browser, backend: Backend) {
  const page = await browser.newPage();
  const cdp = await page.context().newCDPSession(page);
  let requests = 0;
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/logs') requests++;
  });
  await page.addInitScript(() => {
    const sample = (window.sample = {
      start: 0,
      last: 0,
      updates: new Array<number>(),
      tasks: new Array<number>(),
      maxRows: 0,
    });
    new PerformanceObserver((list) => {
      for (const task of list.getEntries())
        if (task.startTime + task.duration >= sample.start)
          sample.tasks.push(task.duration);
    }).observe({ type: 'longtask' });
    new MutationObserver(() => {
      const parent = document.querySelector('[data-log-id]')?.parentElement;
      if (!parent) return;
      sample.maxRows = Math.max(sample.maxRows, parent.childElementCount);
      const last = Number(parent.lastElementChild?.getAttribute('data-log-id'));
      if (last !== sample.last) {
        sample.last = last;
        sample.updates.push(Math.round(performance.now() - sample.start));
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(backend.url + '/?service=bench');
  const rows = page.locator('[data-log-id]');
  await rows.first().waitFor({ state: 'attached' });
  const viewport = page
    .locator('[data-slot="scroll-area-viewport"]')
    .filter({ has: rows });
  async function begin(action: 'click' | 'scroll' | 'watch' = 'watch') {
    requests = 0;
    await viewport.evaluate((el, mode) => {
      Object.assign(window.sample, {
        start: performance.now(),
        updates: [],
        tasks: [],
        maxRows: 0,
      });
      if (mode === 'scroll') el.scrollTop = el.scrollHeight;
      if (mode === 'click') {
        const pill = Array.from(document.querySelectorAll('button')).find((b) =>
          b.innerText.includes('1000 new'),
        );
        if (!pill) throw new Error('Missing pending count');
        pill.click();
      }
    }, action);
  }
  async function verify() {
    const ids = await rows.evaluateAll((elements) =>
      elements.map((el) => Number(el.getAttribute('data-log-id'))),
    );
    const expected = await backend.db.findLogs({
      service_name: ['bench'],
      order: 'id',
      limit: 1000,
    });
    assert.ok(ids.length > 0 && ids.length <= 1000);
    assert.deepEqual(
      ids,
      expected.data
        .slice(0, ids.length)
        .map((row) => row.id)
        .toReversed(),
    );
    return ids.length;
  }
  async function finish(
    label: string,
    stopped = performance.now(),
    inputMs?: number,
  ) {
    const latest = await backend.db.findLogs({
      service_name: ['bench'],
      order: 'id',
      limit: 1,
    });
    await page.waitForFunction(
      (id) => window.sample.last === id,
      latest.data[0]!.id,
    );
    const lag = Math.round(performance.now() - stopped);
    await wait(120);
    const count = await verify();
    const stats = await page.evaluate(() => window.sample);
    assert.ok(stats.maxRows <= 1000);
    const heap = await cdp.send('Runtime.getHeapUsage');
    console.log(
      JSON.stringify({
        label,
        requests,
        count,
        peak: stats.maxRows,
        heapMiB: Math.round(heap.usedSize / 2 ** 20),
        updatesMs: stats.updates,
        longestMs: Math.max(0, ...stats.tasks),
        lagMs: lag,
        inputMs,
      }),
    );
  }
  async function hold() {
    await viewport.evaluate((el) => {
      el.scrollTop = 400;
    });
    await wait(150);
    return rows.last().getAttribute('data-log-id');
  }
  return { page, begin, finish, hold, rows };
}

async function run(browser: Browser, backend: Backend) {
  let sequence = 0;
  async function write(count: number, rate?: number) {
    const start = performance.now();
    for (let i = 0; i < count; i++) {
      if (rate && i % Math.max(1, rate / 20) === 0)
        await wait(Math.max(0, start + (i * 1000) / rate - performance.now()));
      sequence++;
      const log = {
        service_name: 'bench',
        level: 'info',
        message: 'log ' + String(sequence),
        timestamp: -sequence,
        attributes: { a: 1, b: 'foo', c: { nested: [1, 2, 3] }, d: { foo: 4 } },
      };
      if (sequence % 31 === 0)
        await backend.db.createLog({ ...log, service_name: 'excluded' });
      await backend.db.createLog(log);
    }
    if (rate) {
      await wait(
        Math.max(0, start + (count * 1000) / rate - performance.now()),
      );
      console.log(
        JSON.stringify({
          rate,
          achieved: Math.round((count * 1000) / (performance.now() - start)),
        }),
      );
    }
  }
  await write(50);
  const viewer = await reader(browser, backend);
  await write(950);
  await viewer.finish('warmup');
  if (!process.argv.includes('--rates')) {
    for (const count of [1000, 1000, 1000, 5000]) {
      const toggle = viewer.page.getByTestId('tail-toggle');
      await toggle.click();
      await write(count);
      await viewer.begin();
      await toggle.click();
      await viewer.finish('burst ' + String(count));
    }
    const missing = 1000 - (await viewer.rows.count());
    if (missing > 0) {
      await viewer.begin();
      await write(missing);
      await viewer.finish('refill');
    }
    for (const mode of ['click', 'scroll'] as const) {
      await viewer.hold();
      await write(1000);
      await viewer.page.getByRole('button', { name: /1000 new/ }).waitFor();
      const stopped = performance.now();
      const reveal = viewer.begin(mode);
      await wait(25);
      const start = performance.now();
      await viewer.page.keyboard.press('Shift');
      const latency = Math.round(performance.now() - start);
      await reveal;
      await viewer.finish(mode, stopped, latency);
    }
  }
  if (process.argv.includes('--bursts')) return;
  for (const rate of [10, 100, 500, 1000]) {
    await viewer.begin();
    await write(rate * 4, rate);
    await viewer.finish('rate ' + String(rate));
  }
  const second = await reader(browser, backend);
  const held = await viewer.hold();
  await Promise.all([viewer.begin(), second.begin()]);
  await write(6000, 100);
  const stopped = performance.now();
  await second.finish('second reader', stopped);
  assert.equal(await viewer.rows.last().getAttribute('data-log-id'), held);
  await viewer.page.getByRole('button', { name: '↓ live' }).click();
  await viewer.finish('detached recovery', stopped);
}

const executablePath = process.env['PLAYWRIGHT_CHROMIUM_PATH'];
const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  console.log(cpus()[0]?.model, process.platform, release(), browser.version());
  const backend = await startBackend();
  try {
    await run(browser, backend);
  } finally {
    await backend.close();
  }
} finally {
  await browser.close();
}
