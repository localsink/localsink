import { checkBrowserChunk } from './check-browser-chunk.ts';

it.each([
  'eval(x)',
  'new Function("x")',
  'Function("x")',
  'const F=Function;new F(x)',
])('reports dynamic code in %s', (code) => {
  expect(checkBrowserChunk(code, [])).toContain(code);
});

it('reports a Zod module even without a recognizable constructor', () => {
  expect(checkBrowserChunk('', ['/app/node_modules/zod/v4/core.js'])).toContain(
    'zod',
  );
});

it('permits ordinary text and type checks', () => {
  expect(
    checkBrowserChunk('const label="Function";x instanceof Function', []),
  ).toBeNull();
});
