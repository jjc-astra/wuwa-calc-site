import React, { useEffect, useMemo, useRef } from 'react';
import { useRankingsStore, entryKey } from '../../store/useRankingsStore';
import { RANKING_TABS, windowOfTab } from '../../data/rankingTabs';
import type { RankingTab } from '../../data/rankingTabs';
import { dpsFieldOf } from '../../data/dpsWindows';
import { ChromeTabs } from '../results/ChromeTabs';
import { RankingFilterToolbar } from './RankingFilterToolbar';
import { SegmentedToggle } from '../common/SegmentedToggle';
import { RankingRow } from './RankingRow';
import { RankingTagSearch } from './RankingTagSearch';
import { RankedListStatus } from './RankedListStatus';
import { useRankedList } from './useRankedList';
import type { RankingEntry } from '../../store/useRankingsStore';

const PAGE_SIZE_OPTIONS = [10, 20, 50];

/** Rotation Rankings: filtered, sorted and paged. */
export const RotationRankingsPage: React.FC = () => {
  const {
    status, entries, error, load,
    activeTab, setActiveTab,
    searchTags, setSearchTags,
    pins, togglePin,
    condensed, setCondensed,
    filters, setFilters,
    page, pageSize, setPage, setPageSize,
    hasHydrated
  } = useRankingsStore();

  useEffect(() => {
    load();
  }, [load]);

  const list = useRankedList(entries, filters, searchTags, activeTab, pins);
  const { visible, pinned } = list;
  // Pinned rows sit on top, with the rank they'd have in the list.
  const ranks = useMemo(() => new Map(visible.map((entry, i) => [entryKey(entry), i + 1])), [visible]);
  const pinnedKeys = new Set(pins.map(entryKey));
  const unpinned = visible.filter(entry => !pinnedKeys.has(entryKey(entry)));

  const maxDps = Math.max(0, ...[...pinned, ...visible.slice(0, 1)].map(entry => entry.dpsStats[dpsFieldOf(windowOfTab(activeTab))] ?? 0));

  // Reset to page 1 on filter changes, but not on rehydration.
  const skippedHydrationRun = useRef(false);
  useEffect(() => {
    if (!hasHydrated) return;
    if (!skippedHydrationRun.current) { skippedHydrationRun.current = true; return; }
    setPage(1);
  }, [searchTags, filters, activeTab, hasHydrated, setPage]);

  const totalPages = Math.max(1, Math.ceil(unpinned.length / pageSize));
  // Entries can shrink under the current page.
  const safePage = Math.min(page, totalPages);
  const pageEntries = unpinned.slice((safePage - 1) * pageSize, safePage * pageSize);

  const renderRow = (entry: RankingEntry) => {
    const key = entryKey(entry);
    return (
      <RankingRow
        key={key}
        rank={ranks.get(key) ?? null}
        entry={entry}
        activeTab={activeTab}
        maxDps={maxDps}
        pin={{ isPinned: pinnedKeys.has(key), onToggle: () => togglePin(entry) }}
      />
    );
  };

  return (
    <div className="rankings-page">
      <div className="rankings-page-body">
        <div className="rankings-sidebar">
          <div className="panel-header-main">Search and Filter</div>
          <RankingTagSearch entries={entries} tags={searchTags} onChange={setSearchTags} />
          <RankingFilterToolbar filters={filters} onChange={setFilters} />
        </div>

        <div className="rankings-main">
          <div className="panel-header-main">Rankings</div>
          <div className="rankings-tab-panel">
            <ChromeTabs
              tabs={RANKING_TABS}
              activeId={activeTab}
              onSelect={id => setActiveTab(id as RankingTab)}
              trailing={
                <SegmentedToggle
                  ariaLabel="Row size"
                  value={condensed ? 'condensed' : 'detailed'}
                  onChange={size => setCondensed(size === 'condensed')}
                  options={[
                    { value: 'detailed', label: 'Detailed' },
                    { value: 'condensed', label: 'Condensed', tooltip: 'One line per rotation: hides weapons, echo sets, authors and the Experimental tag' }
                  ]}
                />
              }
            />
            <div className="rankings-tab-panel-body">
              <div className={`ranking-list ${condensed ? 'is-condensed' : ''}`}>
                {status === 'loading' && entries.length === 0 && (
                  <div className="results-empty">Calculating rotations...</div>
                )}
                {status === 'error' && <div className="results-empty">Failed to load rankings: {error}</div>}
                {pinned.length > 0 && <div className="ranking-pinned">{pinned.map(renderRow)}</div>}
                <RankedListStatus list={list} ready={status === 'ready'} />
                {pageEntries.map(renderRow)}
              </div>

              {unpinned.length > 0 && (
                <div className="ranking-pagination">
                  <SegmentedToggle
                    ariaLabel="Rows per page"
                    value={pageSize}
                    onChange={setPageSize}
                    options={PAGE_SIZE_OPTIONS.map(size => ({ value: size, label: size }))}
                  />

                  <div className="ranking-pagination-nav">
                    <button
                      type="button"
                      className="base-btn text-xs"
                      disabled={safePage <= 1}
                      onClick={() => setPage(safePage - 1)}
                    >
                      Prev
                    </button>
                    <span className="ranking-pagination-status">Page {safePage} of {totalPages}</span>
                    <button
                      type="button"
                      className="base-btn text-xs"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage(safePage + 1)}
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
