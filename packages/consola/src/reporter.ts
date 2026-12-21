import type { ConsolaReporter, LogObject } from 'consola';

import { createClient } from '@localsink/sdk';
import type { LocalsinkClient, TransportOptions } from '@localsink/sdk';

import { mapConsolaLog } from './mapper.ts';

export class LocalsinkReporter implements ConsolaReporter {
  private readonly client: LocalsinkClient;
  private readonly pending = new Set<Promise<void>>();

  constructor(opts: TransportOptions) {
    this.client = createClient(opts);
  }

  log(logObj: LogObject): void {
    try {
      const request = this.client.log(mapConsolaLog(logObj));
      this.pending.add(request);
      void request.then(() => this.pending.delete(request));
    } catch {
      // A value that can't be read must not affect the application
    }
  }

  /** Resolves once the logs sent so far have settled. */
  async flush(): Promise<void> {
    await Promise.all(this.pending);
  }
}
