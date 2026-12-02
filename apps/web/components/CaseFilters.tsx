'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';

const STATUS_OPTIONS = ['draft', 'pending', 'approved', 'rejected'] as const;

export default function CaseFilters({ basePath }: { basePath: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const search = searchParams.get('search') || '';
  const selectedStatuses = searchParams.getAll('status');
  const sort = searchParams.get('sort') || 'date_desc';

  const buildUrl = useCallback(
    (updates: Record<string, string | string[] | null>) => {
      const params = new URLSearchParams();
      const finalSearch = updates.search !== undefined ? updates.search : search;
      const finalStatuses = updates.status !== undefined ? updates.status : selectedStatuses;
      const finalSort = updates.sort !== undefined ? updates.sort : sort;

      if (finalSearch && typeof finalSearch === 'string') params.set('search', finalSearch);
      if (Array.isArray(finalStatuses)) {
        finalStatuses.forEach((s) => params.append('status', s));
      }
      if (finalSort && typeof finalSort === 'string' && finalSort !== 'date_desc') params.set('sort', finalSort);
      params.set('page', '1');

      const qs = params.toString();
      return qs ? `${basePath}?${qs}` : basePath;
    },
    [basePath, search, selectedStatuses, sort],
  );

  function handleSearch(value: string) {
    router.push(buildUrl({ search: value }));
  }

  function handleStatusToggle(status: string, checked: boolean) {
    const next = checked
      ? [...selectedStatuses, status]
      : selectedStatuses.filter((s) => s !== status);
    router.push(buildUrl({ status: next }));
  }

  function handleSort(value: string) {
    router.push(buildUrl({ sort: value }));
  }

  return (
    <div className="case-filters">
      <input
        type="text"
        defaultValue={search}
        onChange={(e) => handleSearch(e.target.value)}
        placeholder="Search by template name..."
        className="case-search"
      />
      <div className="flex items-center gap-1.5 flex-wrap">
        {STATUS_OPTIONS.map((status) => {
          const checked = selectedStatuses.includes(status);
          return (
            <label
              key={status}
              className="case-chip"
              data-checked={checked ? 'true' : 'false'}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => handleStatusToggle(status, e.target.checked)}
                className="sr-only"
              />
              {status.charAt(0).toUpperCase() + status.slice(1)}
            </label>
          );
        })}
      </div>
      <select
        aria-label="Sort cases"
        value={sort}
        onChange={(e) => handleSort(e.target.value)}
        className="case-select"
      >
        <option value="date_desc">Date (newest)</option>
        <option value="date_asc">Date (oldest)</option>
        <option value="status_asc">Status (A-Z)</option>
        <option value="status_desc">Status (Z-A)</option>
      </select>
    </div>
  );
}
