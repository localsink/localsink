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
      ? {
          ...this.serializeError(extracted.error),
          type: extracted.error.constructor.name,
        }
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
}
