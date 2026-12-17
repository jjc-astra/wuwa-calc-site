import React from 'react';
import { ChromeTabs } from '../results/ChromeTabs';
import { SegmentedToggle } from '../common/SegmentedToggle';
import { useRankingsStore } from '../../store/useRankingsStore';
import { RANKING_TABS } from '../../data/rankingTabs';
import type { RankingTab } from '../../data/rankingTabs';

interface RankingTabStripProps {
  activeTab: RankingTab;
  onSelect: (tab: RankingTab) => void;
}

/** Ranking tabs, with the row size shared by every rankings list. */
export const RankingTabStrip: React.FC<RankingTabStripProps> = ({ activeTab, onSelect }) => {
  const condensed = useRankingsStore(state => state.condensed);
  const setCondensed = useRankingsStore(state => state.setCondensed);

  return (
    <ChromeTabs
      tabs={RANKING_TABS}
      activeId={activeTab}
      onSelect={id => onSelect(id as RankingTab)}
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
  );
};
