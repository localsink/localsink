# @localsink/console

Forward `console.*` calls to a running localsink server.

Start a localsink server with `npx localsink`; see the
[main README](https://github.com/localsink/localsink#readme) for setup.

Patches `console.log`, `error`, `warn`, `info`, `debug`, and `trace` so each call is also POSTed to localsink. The original method still writes to stdout/stderr — nothing is suppressed.

## Install

```sh
npm install @localsink/console
```

Requires Node.js 24 or later.

## Usage

```ts
import { localsink } from '@localsink/console';

const uninstall = localsink({
  serviceName: 'my-app',
  url: 'http://localhost:3000', // optional, this is the default
});

console.log('hello world');
console.error(new TypeError('boom'));

// on shutdown — restores console and resolves once in-flight logs are sent
await uninstall();
```

The first `Error` argument is lifted into the structured `error` field (`message`, `stack`, `type`); all arguments are joined into the `message` (so `%s` / `%d` specifiers work), and the fields of plain object arguments are also stored as `attributes`. If two objects share a key, the last one wins.

## Next.js

Next.js also uses port 3000 by default, so run localsink on another port:

```sh
npx localsink --port 4000
```

Then install the transport from [`instrumentation.ts`](https://nextjs.org/docs/app/guides/instrumentation), in the project root (or in `src`, if you use it):

```ts
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { localsink } = await import('@localsink/console');
    localsink({ serviceName: 'my-app', url: 'http://localhost:4000' });
  }
}
```

This sends `console.*` calls from server components and route handlers, and uncaught server errors. In development, Next.js also passes browser errors to the server, so those arrive too. The request lines that Next.js prints itself are not sent.

To send browser `console.*` calls as well, also install it in [`instrumentation-client.ts`](https://nextjs.org/docs/app/api-reference/file-conventions/instrumentation-client), next to `instrumentation.ts`:

```ts
import { localsink } from '@localsink/console';

localsink({ serviceName: 'my-app-browser', url: 'http://localhost:4000' });
```

In development, browser errors and logs from server components then appear twice, because Next.js copies them between the browser and the server.

## Options

| Option        | Type     | Default                 | Description                          |
| ------------- | -------- | ----------------------- | ------------------------------------ |
| `serviceName` | `string` | —                       | **Required.** Identifies the source. |
| `url`         | `string` | `http://localhost:3000` | Base URL of the localsink server.    |

The options type is exported as `TransportOptions` for TypeScript callers.

## Notes

- **Idempotent.** A second `localsink(...)` call warns and returns a no-op uninstaller — only the first install takes effect.
- **Silent on failure.** Network errors and non-2xx responses are swallowed; the logger never throws or interrupts your program's control flow.
- **Browsers.** Works in front-end code too, where it also sends uncaught errors and unhandled promise rejections. Call `localsink()` as early as you can, because anything before it is missed. If localsink isn't running, the browser's own dev tools show a failed request for each call. An uncaught error can appear twice if your framework also logs it with `console.error`.
- **With consola.** In browsers, consola prints through `console`, so using this package together with [`@localsink/consola`](../consola) sends each consola log twice. Use one of them.
- **Cloudflare Workers.** Works by default with a compatibility date of `2026-08-04` or later. With an earlier date, add the `nodejs_compat` flag, or logs can be lost when the response is sent before they are.
- The patched methods forward asynchronously and do not block the calling code.
