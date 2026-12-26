import { format } from 'node:util';

import { serveStatic } from '@hono/node-server/serve-static';
import { zValidator } from '@hono/zod-validator';
import {
  createMcpHandler,
  localhostAllowedOrigins,
  originValidationResponse,
} from '@modelcontextprotocol/server';
import { Hono } from 'hono';
import type { MiddlewareHandler, ValidationTargets } from 'hono';
import { cors } from 'hono/cors';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';

import {
  ingestPayloadSchema,
  licenseKeyInputSchema,
} from '@localsink/contract';

import type { Database } from './database.ts';
import { InvalidQueryError, logsQuerySchema } from './database.ts';
import type { LicenseManager } from './license/manager.ts';
import { createMcpServer } from './mcp/server.ts';
import {
  otlpBodyLimit,
  otlpError,
  otlpSuccess,
  readOtlp,
} from './otlp/http.ts';
import { traceRequest } from './otlp/protobuf.ts';
import { mapTraces } from './otlp/traces.ts';

const logIdParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const validate = <
  Schema extends z.ZodType,
  Target extends keyof ValidationTargets,
>(
  target: Target,
  schema: Schema,
) =>
  zValidator(target, schema, (result, c) => {
    if (!result.success) {
      throw new HTTPException(400, {
        res: c.json(
          { error: 'Invalid request.', issues: result.error.issues },
          400,
        ),
      });
    }
  });

export interface CreateAppOptions {
  /**
   * Directory holding the built SPA. Omit to serve the API and MCP only, which
   * is the dev setup: Vite serves the SPA and proxies here.
   */
  staticDir?: string;
  /** Host names to answer requests for. Omit to answer any. */
  allowedHosts?: string[];
  /**
   * Origins, besides localhost ones, whose web pages may send logs, such as
   * `https://myapp.test`. Matched exactly.
   */
  ingestOrigins?: string[];
  /**
   * Serves /api/license when present. Only the CLI passes one: a server
   * started from code (test-harness, e2e) never reads a key or calls the
   * licensing service.
   */
  license?: LicenseManager;
}

/**
 * Refuses web pages that aren't on localhost. The MCP spec requires this on
 * /mcp. Ingest needs it too, since agents read whatever is written there.
 */
const localOriginsOnly: MiddlewareHandler = async (c, next) =>
  originValidationResponse(c.req.raw, localhostAllowedOrigins()) ??
  (await next());

export function createApp(database: Database, options: CreateAppOptions = {}) {
  const { findLogs, getMeta, findLogById, createLog, createSpans } = database;

  const app = new Hono();

  app.onError((error, c) => {
    if (error instanceof HTTPException) {
      return error.getResponse();
    }
    if (error instanceof InvalidQueryError) {
      return c.json({ error: error.message }, 400);
    }
    process.stderr.write(`${format(error)}\n`);
    return c.json({ error: 'Internal server error.' }, 500);
  });

  // HSTS is off: localsink is served over plain HTTP, where browsers ignore it.
  app.use(secureHeaders({ strictTransportSecurity: false }));

  const { allowedHosts } = options;
  if (allowedHosts) {
    app.use('*', async (c, next) => {
      if (!allowedHosts.includes(new URL(c.req.url).hostname)) {
        throw new HTTPException(403, {
          res: c.json({ error: 'Host not allowed.' }, 403),
        });
      }
      await next();
    });
  }

  // Before csrf(), so the SDK answers wrong methods and media types itself.
  const mcpHandler = createMcpHandler(() => createMcpServer(database));
  app.all('/mcp', localOriginsOnly, (c) => mcpHandler.fetch(c.req.raw));

  app.all('/mcp/*', (c) => c.json({ error: 'Not found.' }, 404));

  app.use(csrf());

  // Only ingest is shared cross-origin, for browser apps on localhost and
  // the origins the user trusts.
  const ingestCors = cors({ allowMethods: ['POST'] });
  const ingestOriginsOnly: MiddlewareHandler = async (c, next) =>
    options.ingestOrigins?.includes(c.req.header('origin') ?? '')
      ? next()
      : localOriginsOnly(c, next);

  app.get('/api/logs/meta', async (c) => {
    const meta = await getMeta();
    return c.json(meta);
  });

  app.get('/api/logs', validate('query', logsQuerySchema), async (c) => {
    const filter = c.req.valid('query');
    const page = await findLogs(filter);
    return c.json(page);
  });

  app.get('/api/logs/:id', validate('param', logIdParamSchema), async (c) => {
    const { id } = c.req.valid('param');
    const log = await findLogById(id);
    if (!log) {
      return c.json({ error: `Log with ID ${String(id)} not found.` }, 404);
    }
    return c.json(log);
  });

  app.options('/api/logs', ingestOriginsOnly, ingestCors);

  app.post(
    '/api/logs',
    ingestOriginsOnly,
    ingestCors,
    validate('json', ingestPayloadSchema),
    async (c) => {
      const log = c.req.valid('json');
      await createLog(log);
      return c.body(null, 201);
    },
  );

  // OpenTelemetry exporters. The path is fixed by the OTLP spec.
  app.options('/v1/traces', ingestOriginsOnly, ingestCors);

  app.post(
    '/v1/traces',
    ingestOriginsOnly,
    ingestCors,
    otlpBodyLimit,
    async (c) => {
      const mapped = mapTraces(await readOtlp(c, traceRequest));
      if (!mapped) return otlpError(c, 400, 'Not an OTLP trace request.');
      await createSpans(mapped.spans);
      return otlpSuccess(c, mapped.rejected);
    },
  );

  const { license } = options;
  if (license) {
    const ENV_MANAGED = 'The license key is set by LOCALSINK_LICENSE_KEY.';

    app.get('/api/license', async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await license.status());
    });

    app.put(
      '/api/license',
      validate('json', licenseKeyInputSchema),
      async (c) => {
        c.header('Cache-Control', 'no-store');
        if (license.source === 'env')
          return c.json({ error: ENV_MANAGED }, 409);
        const { key } = c.req.valid('json');
        return c.json(await license.activate(key));
      },
    );

    app.post('/api/license/check', async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await license.check());
    });

    app.delete('/api/license', async (c) => {
      c.header('Cache-Control', 'no-store');
      if (license.source === 'env') return c.json({ error: ENV_MANAGED }, 409);
      return c.json(await license.remove());
    });
  }

  app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404));

  if (options.staticDir) {
    const root = options.staticDir;
    app.use('*', serveStatic({ root }));
    app.get('*', serveStatic({ path: 'index.html', root }));
  }

  return app;
}
