import { DEFAULT_URL, TransportOptionsSchema, sendLog } from '@localsink/http';
import type { TransportOptions } from '@localsink/http';

import { normalizeLog } from './normalize.ts';
import type { LogInput } from './normalize.ts';

export interface LocalsinkClient {
  log(input: LogInput): Promise<void>;
}

export function createClient(opts: TransportOptions): LocalsinkClient {
  const { serviceName, url } = TransportOptionsSchema.parse(opts);
  const endpoint = new URL('/api/logs', url ?? DEFAULT_URL).toString();

  return {
    log(input: LogInput): Promise<void> {
      try {
        const fields = normalizeLog(input);
        return sendLog(endpoint, { ...fields, service_name: serviceName });
      } catch {
        // An unreadable value, such as a throwing getter, must not affect the application
        return Promise.resolve();
      }
    },
  };
}
