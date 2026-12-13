import type { Filters } from '@/lib/tail-state.ts';
import type { LogSearch } from '@/router.ts';
import { getRouteApi } from '@tanstack/react-router';

const route = getRouteApi('/');
type Facet = 'service' | 'level';

export function useLogFilters() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const selectedServices = new Set(search.service?.split(','));
  const selectedLevels = new Set(search.level?.split(','));
  const query = search.q ?? '';
  const filters: Filters = {};
  if (selectedServices.size) filters.service_name = [...selectedServices];
  if (selectedLevels.size) filters.level = [...selectedLevels];
  if (query.trim()) filters.q = query.trim();

  function setFacet(name: Facet, value?: string) {
    void navigate({
      to: '.',
      search: (prev: LogSearch) => {
        const selected = new Set(prev[name]?.split(','));
        if (value === undefined) selected.clear();
        else if (!selected.delete(value)) selected.add(value);
        return { ...prev, [name]: [...selected].join(',') || undefined };
      },
    });
  }
  function setQuery(value: string) {
    void navigate({
      to: '.',
      replace: true,
      search: (prev) => ({ ...prev, q: value || undefined }),
    });
  }
  return {
    selectedServices,
    selectedLevels,
    query,
    filters,
    setFacet,
    setQuery,
  };
}
