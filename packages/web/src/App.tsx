import { AppSidebar } from '@/components/app-sidebar.tsx';
import { ConnectionBanner } from '@/components/connection-banner.tsx';
import { LicenseDialog } from '@/components/license-dialog.tsx';
import { LogList } from '@/components/log-list.tsx';
import { LogSearch } from '@/components/log-search.tsx';
import { ModeToggle } from '@/components/mode-toggle.tsx';
import { Topbar } from '@/components/topbar.tsx';
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar.tsx';
import { useLogFilters } from '@/hooks/use-log-filters.ts';
import { useLogTail } from '@/hooks/use-log-tail.ts';
import { fetchMeta } from '@/lib/api.ts';
import { useQuery } from '@tanstack/react-query';

export function ViewerError() {
  return (
    <div role="alert" className="p-6">
      The log viewer couldn't display this response.{' '}
      <button
        type="button"
        className="underline"
        onClick={() => window.location.reload()}
      >
        Reload viewer
      </button>
    </div>
  );
}

export function App() {
  const {
    selectedServices,
    selectedLevels,
    filters,
    query,
    setFacet,
    setQuery,
  } = useLogFilters();
  const { data: meta = null, refetch } = useQuery({
    queryKey: ['meta'],
    queryFn: ({ signal }) => fetchMeta(signal),
    retry: false,
    refetchInterval: 5000,
  });
  const {
    view,
    paused,
    connection: conn,
    retry,
    toggle,
    load,
    jump,
    setPinned,
  } = useLogTail(filters);

  return (
    <SidebarProvider className="h-svh overflow-hidden">
      <AppSidebar
        meta={meta}
        selectedServices={selectedServices}
        selectedLevels={selectedLevels}
        setFacet={setFacet}
        conn={conn}
        paused={paused}
        onToggleTail={toggle}
      />
      <SidebarInset className="flex min-h-0 min-w-0 flex-col overflow-hidden">
        <header className="flex h-[52px] flex-none items-center gap-3 border-b border-ls-border-soft px-5">
          <SidebarTrigger />
          <Topbar
            meta={meta}
            selectedServices={selectedServices}
            selectedLevels={selectedLevels}
          />
          <div className="ml-auto flex items-center gap-3">
            <LicenseDialog />
            <ModeToggle />
          </div>
        </header>
        <ConnectionBanner
          paused={paused}
          seeded={view.seeded}
          conn={conn}
          onRetry={() => {
            retry();
            void refetch();
          }}
        />
        <LogList
          view={view}
          onPinnedChange={setPinned}
          onJumpToLive={jump}
          onLoad={load}
        />
        <div className="flex-none border-t border-ls-border-soft px-5 pt-3 pb-4">
          <LogSearch query={query} onCommit={setQuery} />
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
