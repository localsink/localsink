# @localsink/nestjs

[NestJS](https://github.com/nestjs/nest) logger that forwards logs to a running localsink server.

Start a localsink server with `npx localsink`; see the
[main README](https://github.com/localsink/localsink#readme) for setup.

Extends Nest's built-in `ConsoleLogger`, so logs still print to your terminal as before.

## Install

```sh
npm install @localsink/nestjs
```

Requires Node.js 24 or later and NestJS 12.2 or later.

`@nestjs/common` is a peer dependency.

## Usage

```ts
import { NestFactory } from '@nestjs/core';

import { LocalsinkLogger } from '@localsink/nestjs';

import { AppModule } from './app.module.js';

const app = await NestFactory.create(AppModule, {
  logger: new LocalsinkLogger({
    serviceName: 'my-app',
    url: 'http://localhost:3000', // optional, this is the default
  }),
});
```

Keep using Nest's `Logger` everywhere else:

```ts
import { Logger } from '@nestjs/common';

const logger = new Logger('CatsService');

logger.log('created cat', { catId: 7, traceId: 'abc123' });
logger.error('failed', new Error('boom'));
```

The Nest context (`CatsService`) becomes `logger`. An `Error` argument becomes the structured `error` field; `traceId`/`trace_id` and `spanId`/`span_id` are lifted to top-level columns; any other params end up in `attributes` and are full-text searchable.

Already using `nestjs-pino` or `nest-winston`? Use [`@localsink/pino`](../pino) or [`@localsink/winston`](../winston) instead.

## Options

Nest's `ConsoleLogger` options (`json`, `logLevels`, `redact`, …) are honored. `json` only changes what your terminal shows. localsink-specific options:

| Option        | Type     | Default                 | Description                          |
| ------------- | -------- | ----------------------- | ------------------------------------ |
| `serviceName` | `string` | —                       | **Required.** Identifies the source. |
| `url`         | `string` | `http://localhost:3000` | Base URL of the localsink server.    |

For TypeScript callers, `LocalsinkLoggerOptions` is the constructor's full
options type. `TransportOptions` (the localsink half alone) is also exported.

## Notes

- Logs are sent in the background. Before calling `process.exit()`, `await logger.flush()` so logs in flight are not lost.
- By default, Nest exits the process as soon as startup fails, before the error can be sent. To capture it, pass `abortOnError: false` to `NestFactory.create`, then catch the error and flush.
- **Never throws.** Network errors and non-2xx responses are swallowed, and each request times out after three seconds, so localsink being down can't break your application.
