# @localsink/consola

[Consola](https://github.com/unjs/consola) reporter that forwards logs to a running localsink server.

Start a localsink server with `npx localsink`; see the
[main README](https://github.com/localsink/localsink#readme) for setup.

## Install

```sh
npm install consola @localsink/consola
```

Requires Node.js 24 or later.

`consola` is a peer dependency (`^3.1.0`).

## Usage

```ts
import { consola } from 'consola';

import { LocalsinkReporter } from '@localsink/consola';

consola.addReporter(
  new LocalsinkReporter({
    serviceName: 'my-app',
    url: 'http://localhost:3000', // optional, this is the default
  }),
);

consola.withTag('db').info('connected', { traceId: 'abc123', ms: 12 });
consola.error('failed', new Error('boom'));
```

Logs still print to the terminal as before. Add the reporter before calling `withTag()`, `withDefaults()` or `create()`, because those copy the reporters that exist at the time.

| consola                                   | localsink                          |
| ----------------------------------------- | ---------------------------------- |
| type (`info`, `success`, `fail`, …)       | `level`                            |
| tag                                       | `logger`                           |
| the first `Error` argument                | `error`                            |
| `traceId`/`trace_id`, `spanId`/`span_id`  | `trace_id`, `span_id`              |
| objects, and extra fields of a log object | `attributes`, full-text searchable |

## Options

| Option        | Type     | Default                 | Description                          |
| ------------- | -------- | ----------------------- | ------------------------------------ |
| `serviceName` | `string` | —                       | **Required.** Identifies the source. |
| `url`         | `string` | `http://localhost:3000` | Base URL of the localsink server.    |

The options type is exported as `TransportOptions` for TypeScript callers.

## Notes

- Only logs that consola itself would print are sent. By default that leaves out `debug` and `trace`; set `consola.level = 5` to include them. Under a test runner, consola only prints warnings and errors.
- When the same log repeats quickly, consola combines the repeats into one, and localsink receives that one.
- **Browsers.** Works in front-end code too, with `consola` or `consola/browser`. Don't also use [`@localsink/console`](../console) there: consola prints through `console` in browsers, so each log would be sent twice.
- `await reporter.flush()` waits for in-flight requests, so call it before exiting.
- **Never throws.** Network errors and non-2xx responses are swallowed, and each request times out after three seconds, so localsink being down can't break your application.
