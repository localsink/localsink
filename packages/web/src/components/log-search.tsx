import { Input } from '@/components/ui/input.tsx';
import { nonEmptyString } from '@/lib/search.ts';
import { useDebouncer } from '@tanstack/react-pacer';
import { useRouter } from '@tanstack/react-router';
import { useEffect, useState, useEffectEvent } from 'react';

export function LogSearch({
  query,
  onCommit,
}: {
  query: string;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(query);
  const { cancel, maybeExecute } = useDebouncer(onCommit, { wait: 250 });
  const router = useRouter();
  const syncNavigation = useEffectEvent((rawSearch: string, push: boolean) => {
    const parsed = router.options.parseSearch(rawSearch);
    const destination = nonEmptyString(parsed['q']) ?? '';
    if (push && destination === query) return;
    cancel();
    setDraft(destination);
  });
  useEffect(() => {
    // The router may normalize the URL with REPLACE on mount. After mount
    // only this search box changes q via REPLACE. Its acknowledgments can
    // arrive after the next keystroke. Revisit if another writer uses it.
    const unsubscribe = router.history.subscribe(({ action, location }) => {
      if (action.type !== 'REPLACE')
        syncNavigation(location.search, action.type === 'PUSH');
    });
    return () => {
      unsubscribe();
      cancel();
    };
  }, [router, cancel]);
  return (
    <Input
      data-testid="log-search"
      aria-label="Search logs"
      placeholder="Search logs…"
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value);
        maybeExecute(event.target.value);
      }}
    />
  );
}
