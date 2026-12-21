# @localsink/sdk

Ergonomic client for sending logs to a localsink server programmatically.

Start a localsink server with `npx localsink`; see the
[main README](https://github.com/localsink/localsink#readme) for setup.

If you are wiring up an existing logger, prefer [`@localsink/pino`](../pino), [`@localsink/winston`](../winston), [`@localsink/consola`](../consola), or [`@localsink/console`](../console). Use this SDK directly for ad-hoc instrumentation or when building a custom transport.

## Install

```sh
npm install @localsink/sdk
```

Requires Node.js 24 or later.

## Usage

```ts
import { createClient } from '@localsink/sdk';

const client = createClient({
  serviceName: 'my-app',
  url: 'http://localhost:3000', // optional, this is the default
});

await client.log({
  timestamp: Date.now(),
  level: 'info',
  message: 'request handled',
  trace_id: 'abc123',
  attributes: { userId: 42, route: '/checkout' },
});

await client.log({
  timestamp: Date.now(),
  level: 'error',
  message: 'failed to charge card',
  error: new Error('stripe timeout'),
});
```

## API

### `createClient(opts): LocalsinkClient`

`opts` is `{ serviceName: string, url?: string }` (validated by `TransportOptionsSchema`). Returns a client whose `log(input)` method POSTs to `<url>/api/logs`, automatically attaching `service_name` from `opts.serviceName`.

### `client.log(input): Promise<void>`

`input` is `LogInput`. Only `level` and `message` are required:

| Field        | Type                               | Notes                                                                                                                        |
| ------------ | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `timestamp`  | `number \| string \| Date \| null` | Epoch milliseconds or a date. Defaults to now if missing or invalid.                                                         |
| `level`      | `string`                           | Free-form (`info`, `error`, …); no enum.                                                                                     |
| `message`    | `string`                           | Required, but may be empty.                                                                                                  |
| `trace_id`   | `string \| number \| null`         | Optional.                                                                                                                    |
| `span_id`    | `string \| number \| null`         | Optional.                                                                                                                    |
| `logger`     | `string \| null`                   | Optional, e.g. the upstream logger's name.                                                                                   |
| `error`      | `unknown`                          | An `Error`, an object such as `{ message, stack, type }` with any extra keys, or any other value, which becomes the message. |
| `attributes` | `Record<string, unknown> \| null`  | Free-form structured data; FTS-searchable.                                                                                   |

`log` resolves to `void` and **never rejects** — `@localsink/http` swallows transport failures so localsink being down can't break your application. Values the server would reject are converted first. An attribute or error field that can't be serialized, such as a circular reference, is left out, and the rest of the log is still sent.

### `formatMessage(...args): string`

Joins the arguments of a `console.log`-style call into one message, including `%s`-style placeholders. Works in browsers as well as Node.js.

### Types

`TransportOptions` (the `createClient` options), `LocalsinkClient` (the returned
client) and `LogInput` are all exported, alongside the `TransportOptionsSchema`
used to validate options at runtime. The localsink logger transports build on
these, so they are also what you want when writing your own.
