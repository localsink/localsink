// Check the emitted code as well as module IDs. Zod's parser generator
// aliases Function before constructing a parser, so checking calls alone
// would miss it. This catches the observed forms, not arbitrary obfuscation.
const dynamicCode =
  /\beval\s*\(|\bnew\s+Function\b|(?<![.\w$])Function\s*\(|(?<![=!<>])=\s*Function(?![ \t]*[\w$.(])|\(\s*0\s*,\s*(?:Function|eval)\s*\)\s*\(/u;

export function checkBrowserChunk(
  code: string,
  modules: string[],
): string | null {
  const zod = modules.find((id) =>
    id.replaceAll('\\', '/').includes('/node_modules/zod/'),
  );
  if (zod) return `Unexpected browser dependency: ${zod}`;

  const match = dynamicCode.exec(code);
  if (!match) return null;
  const excerpt = code.slice(Math.max(0, match.index - 80), match.index + 80);
  return `Dynamic code evaluation near: ${excerpt}`;
}
