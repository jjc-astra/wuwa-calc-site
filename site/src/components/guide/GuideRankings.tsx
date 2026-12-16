// Rankings for teams with this unit, with their own filter state.
import React, { useMemo, useState } from 'react';
import { entryKey } from '../../store/useRankingsStore';
import type { RankingEntry } from '../../store/useRankingsStore';
import { DEFAULT_RANKING_FILTERS, SequenceRangeFilters, RotationStyleToggle, DifficultyFilter, ShowToggle, TagGroupToggle } from '../rankings/RankingFilterToolbar';
import type { RankingFilters } from '../rankings/RankingFilterToolbar';
import { RankingRow } from '../rankings/RankingRow';
import { RankedListStatus } from '../rankings/RankedListStatus';
import { useRankedList } from '../rankings/useRankedList';
import { ChromeTabs } from '../results/ChromeTabs';
import { RANKING_TABS, windowOfTab } from '../../data/rankingTabs';
import type { RankingTab } from '../../data/rankingTabs';
import { dpsFieldOf } from '../../data/dpsWindows';
import type { RotationSummary } from '../../types/results';

const PAGE_SIZE = 10;

interface GuideRankingsProps {
  unit: string;
  entries: RankingEntry[];
  // Rows show % of this.
  baseline: RotationSummary | undefined;
  onShowInGuide: (entry: RankingEntry) => void;
}

export const GuideRankings: React.FC<GuideRankingsProps> = ({ unit, entries, baseline, onShowInGuide }) => {
  const [activeTab, setActiveTab] = useState<RankingTab>('twoMin');
  const [filters, setFilters] = useState<RankingFilters>({ ...DEFAULT_RANKING_FILTERS, show: 'all' });
  const [shown, setShown] = useState(PAGE_SIZE);

  const tags = useMemo(() => [{ character: unit, slot: null }], [unit]);
  const list = useRankedList(entries, filters, tags, activeTab);
  const { visible } = list;
  const dpsField = dpsFieldOf(windowOfTab(activeTab));
  const maxDps = visible[0]?.dpsStats[dpsField] ?? 0;
  const baselineDps = baseline?.dpsStats[dpsField] ?? undefined;

  return (
    <div className="guide-section">
      <div className="panel-header-main">{unit} Rankings</div>
      <div className="guide-rankings-filters">
        <SequenceRangeFilters filters={filters} onChange={setFilters} />
        <DifficultyFilter filters={filters} onChange={setFilters} />
        <RotationStyleToggle filters={filters} onChange={setFilters} />
        <ShowToggle filters={filters} onChange={setFilters} />
        <TagGroupToggle filters={filters} onChange={setFilters} />
      </div>
      <div className="rankings-tab-panel">
        <ChromeTabs tabs={RANKING_TABS} activeId={activeTab} onSelect={id => setActiveTab(id as RankingTab)} />
        <div className="rankings-tab-panel-body">
          <div className="ranking-list">
            <RankedListStatus list={list} />
            {visible.slice(0, shown).map((entry, i) => (
              <RankingRow
                key={entryKey(entry)}
                rank={i + 1}
                entry={entry}
                activeTab={activeTab}
                maxDps={maxDps}
                baselineDps={baselineDps}
                guide={{ unit, onShow: () => onShowInGuide(entry) }}
              />
            ))}
          </div>
          {visible.length > shown && (
            <div className="ranking-pagination">
              <button type="button" className="base-btn text-xs" onClick={() => setShown(n => n + PAGE_SIZE)}>
                Show More ({visible.length - shown} left)
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
