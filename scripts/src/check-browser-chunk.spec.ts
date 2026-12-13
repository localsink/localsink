import { checkBrowserChunk } from './check-browser-chunk.ts';

it.each([
  'eval(x)',
  'new Function("x")',
  'Function("x")',
  'const F=Function;new F(x)',
  '(0,Function)("x")',
  '(0, eval)(x)',
])('reports dynamic code in %s', (code) => {
  expect(checkBrowserChunk(code, [])).toContain(code);
});

it('reports a Zod module even without a recognizable constructor', () => {
  expect(checkBrowserChunk('', ['/app/node_modules/zod/v4/core.js'])).toContain(
    'zod',
  );
});

it.each([
  'const label="Function";x instanceof Function',
  'if (x.constructor===Function) {}',
  'if (x.constructor != Function) {}',
])('permits ordinary text and type checks in %s', (code) => {
  expect(checkBrowserChunk(code, [])).toBeNull();
});
