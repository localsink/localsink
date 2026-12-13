import { Button } from '@/components/ui/button.tsx';
import type { ErrorComponentProps } from '@tanstack/react-router';

// Shown when rendering the app throws. The router would otherwise fall back
// to its generic "Something went wrong" screen.
export function RouteError({ reset }: ErrorComponentProps) {
  return (
    <div
      role="alert"
      className="flex h-svh flex-col items-center justify-center gap-4 p-8 font-mono text-[13px]"
    >
      <p className="text-ls-fg">
        The viewer couldn’t display these logs. Try loading the current filters
        again.
      </p>
      <Button variant="outline" size="sm" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
