import { format } from 'node:util';

import { ConsoleLogger } from '@nestjs/common';
import type { ConsoleLoggerOptions, LogLevel } from '@nestjs/common';

import { createClient } from '@localsink/sdk';
import type { LocalsinkClient, TransportOptions } from '@localsink/sdk';

import { mapNestLog } from './mapper.ts';
import { NestLogSchema } from './types.ts';

export type LocalsinkLoggerOptions = TransportOptions & ConsoleLoggerOptions;

export class LocalsinkLogger extends ConsoleLogger {
  private readonly client: LocalsinkClient;
  private readonly pending = new Set<Promise<void>>();

  constructor(opts: LocalsinkLoggerOptions) {
    super(opts);
    this.client = createClient(opts);
  }

  /** Resolves once the logs sent so far have settled. */
  async flush(): Promise<void> {
    await Promise.all(this.pending);
  }

  // Every enabled log passes through here, whether or not `json` is set.
  protected override printMessages(
    messages: unknown[],
    context?: string,
    logLevel: LogLevel = 'log',
    writeStreamType?: 'stdout' | 'stderr',
    errorStack?: unknown,
    params?: Record<string, unknown>,
  ): void {
    // Resolve lazy messages once, so printing and sending don't both call them.
    const resolved = messages.map((message) => this.resolveMessage(message));
    super.printMessages(
      resolved,
      context,
      logLevel,
      writeStreamType,
      errorStack,
      params,
    );

    try {
      this.send(resolved, context, logLevel, errorStack, params);
    } catch {
      // A log that can't be serialized must not affect the application
    }
  }

  private send(
    messages: unknown[],
    context: string | undefined,
    level: LogLevel,
    stack: unknown,
    params: Record<string, unknown> | undefined,
  ): void {
    // Nest redacts inside super.printMessages, so these values are still raw.
    const extracted = this.extractJsonError(
      messages.map((message) => this.redact(message)),
    );
    const error = extracted.error
      ? this.errorFields(extracted.error)
      : stack
        ? { stack }
        : undefined;

    extracted.messages.forEach((message, index) => {
      // Nest's serializer copes with circular references and BigInts.
      const record: unknown = JSON.parse(
        this.stringifyJsonLogObject({
          level,
          context,
          message,
          params: this.redact(params),
          error: index === 0 ? error : undefined,
        }),
      );

      const request = this.client.log(mapNestLog(NestLogSchema.parse(record)));
      this.pending.add(request);
      void request.then(() => this.pending.delete(request));
    });
  }

  private errorFields(error: Error): Record<string, unknown> {
    const fields = this.serializeError(error);
    return {
      ...fields,
      // An error's own type wins, such as body-parser's 'entity.parse.failed'
      type:
        typeof fields['type'] === 'string'
          ? fields['type']
          : error.constructor.name,
      stack: stackWithCauses(error),
    };
  }
}

// The UI shows the stack, so causes are added to it, the same way pino does
function stackWithCauses({
  message,
  stack,
  cause,
}: {
  message?: string | undefined;
  stack?: string | undefined;
  cause?: unknown;
}): string | undefined {
  const stacks = [stack ?? message];
  const seen = new Set<unknown>();
  let next = cause;
  while (next instanceof Error && !seen.has(next)) {
    seen.add(next);
    stacks.push(next.stack ?? next.message);
    next = next.cause;
  }
  if (next !== undefined && !(next instanceof Error)) stacks.push(format(next));
  return stacks.length > 1 ? stacks.join('\ncaused by: ') : stack;
}
