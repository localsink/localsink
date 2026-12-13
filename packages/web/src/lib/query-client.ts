import { QueryClient } from '@tanstack/react-query';

// Every query here either polls on its own schedule (meta, license) or is
// refetched on demand, so focus refetches and retries only add requests. The
// live tail doesn't use TanStack Query at all (see use-log-tail.ts).
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  });
}
