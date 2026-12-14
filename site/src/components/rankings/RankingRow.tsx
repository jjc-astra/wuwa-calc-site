import React, { useState } from 'react';
import { TeamPreview } from '../common/TeamPreview';
import { StackedContributionBar } from './StackedContributionBar';
import { ActionsMenuButton } from '../common/ActionsMenuButton';
import { AvatarIcon } from '../common/AvatarIcon';
import { CalculatorIcon, PinIcon } from '../common/icons';
import { IMAGE_FOLDERS } from '../../data/db';
import { RankingTimelinePanel } from './RankingTimelinePanel';
import { useRankedResults, rosterOf } from './useRankedResults';
import { loadSavedRotation } from '../../store/loadSavedRotation';
import { useComparisonStore } from '../../store/useComparisonStore';
import { DataLoader } from '../../utils/DataLoader';
import { ROTATION_TYPE_LABELS, rotationTypeKey } from '../../data/rotationTypes';
import type { RankingEntry } from '../../store/useRankingsStore';
import type { DpsWindowKey, RankingTag, RotationIssues } from '../../types/results';
import { escapeHtml, tip } from '../../utils/Common';
import { dpsFieldOf } from '../../data/dpsWindows';
import { calculatorPath, guidePath } from '../../config/routes';
import { goTo } from '../../hooks/useRoute';
import type { ActionsMenuItem } from '../common/ActionsMenuButton';

export const RotationTypeBadge: React.FC<{ type: RankingEntry['rotationType'] }> = ({ type }) => (
  <span className={`ranking-row-type-badge caps-tag pill-badge outline-badge ranking-row-type-${rotationTypeKey(type)}`}>{ROTATION_TYPE_LABELS[rotationTypeKey(type)]}</span>
);

const TAG_INFO: Record<RankingTag, { label: string; about: string; issues: keyof RotationIssues }> = {
  experimental: { label: 'Experimental', about: 'Has warnings: check in game that this rotation is possible.', issues: 'warnings' },
  legacy: { label: 'Legacy', about: 'Has errors: broken by later mechanics or calculator changes.', issues: 'errors' }
};

/** Experimental / Legacy badges; the tooltip lists the run's issues once its results load. */
export const RankingTagBadges: React.FC<{ tags?: RankingTag[]; issues?: RotationIssues }> = ({ tags = [], issues }) => (
  <>
    {tags.map(tag => {
      const { label, about, issues: kind } = TAG_INFO[tag];
      const lines = (issues?.[kind] ?? []).map(msg => `<div>${escapeHtml(msg)}</div>`).join('');
      return (
        <span key={tag} className={`caps-tag pill-badge outline-badge ranking-row-tag-${tag}`} {...tip(`<div>${about}</div>${lines}`)}>
          {label}
        </span>
      );
    })}
  </>
);

interface RankingRowProps {
  rank: number;
  entry: RankingEntry;
  activeWindow: DpsWindowKey;
  maxDps: number;
  // % label baseline instead of the top entry.
  baselineDps?: number;
  // Menu items above the standard ones.
  leadingMenuItems?: ActionsMenuItem[];
  // The guide being viewed: its unit's "Open Guide" item is left out.
  guideUnit?: string;
}

/** One ranked rotation, expandable to its timeline. */
export const RankingRow: React.FC<RankingRowProps> = ({ rank, entry, activeWindow, maxDps, baselineDps, leadingMenuItems = [], guideUnit }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const dps = entry.dpsStats[dpsFieldOf(activeWindow)] ?? 0;
  const widthPct = maxDps > 0 ? (dps / maxDps) * 100 : 0;
  const unitNames = entry.characters.filter(Boolean);
  const label = unitNames.join(' · ');
  const results = useRankedResults(entry);
  const forWindow = results?.results.contribution[activeWindow];
  const segments = forWindow?.team ?? [];
  const unitBreakdowns = results ? forWindow?.units ?? {} : null;

  const handleOpenInCalculator = async () => {
    let run;
    try {
      run = await DataLoader.loadRankedRun(entry);
    } catch (err: any) {
      alert(err?.message || String(err));
      return;
    }
    await loadSavedRotation(run);
    goTo(calculatorPath(2));
  };

  // Recalculates, then opens the Calculator to show it.
  const handlePinToComparison = () => {
    useComparisonStore.getState().pinFromRankingEntry(entry);
    goTo(calculatorPath(2));
  };

return (
    <>
      <div
        className={`ranking-row ${isExpanded ? 'is-expanded' : ''}`}
        onClick={() => setIsExpanded(v => !v)}
      >
        <span className={`ranking-row-expand-icon ${isExpanded ? 'is-open' : ''}`}>▶</span>
        <div className="ranking-row-rank">{rank}</div>
        <div className="ranking-row-icons">
          <TeamPreview team={rosterOf(entry, results)} showSets />
        </div>
        <div className="ranking-row-main">
          <div className="ranking-row-label-line">
            <span className="ranking-row-label">{label || 'Empty Team'}</span>
            <div className="ranking-row-badges">
              <RotationTypeBadge type={entry.rotationType} />
              <RankingTagBadges tags={entry.tags} issues={results?.results.issues} />
              {results?.author && (
                <span className="ranking-row-author-badge caps-tag pill-badge outline-badge">By: {results.author}</span>
              )}
            </div>
          </div>
          <StackedContributionBar
            segments={segments}
            unitNames={unitNames}
            unitBreakdowns={unitBreakdowns}
            widthPct={widthPct}
            dpsValue={dps}
            percentLabel={baselineDps ? (dps / baselineDps) * 100 : undefined}
          />
        </div>
        <div className="ranking-row-menu-wrap" onClick={e => e.stopPropagation()}>
          <ActionsMenuButton
            triggerClassName="ranking-row-menu-btn"
            iconSize={20}
            items={[
              ...leadingMenuItems,
              { key: 'open-in-calculator', label: 'Open in Rotation Calculator', icon: <CalculatorIcon size={14} />, onClick: handleOpenInCalculator, separated: true },
              { key: 'pin-to-comparison', label: 'Pin to Comparison', icon: <PinIcon size={14} />, onClick: handlePinToComparison },
              ...unitNames.filter(name => name !== guideUnit).map((name, i) => ({
                key: `guide-${name}`,
                label: `Open ${name} Guide`,
                icon: <AvatarIcon name={name} folder={IMAGE_FOLDERS.CHARACTERS} />,
                onClick: () => goTo(guidePath(name)),
                separated: i === 0
              }))
            ]}
          />
        </div>
      </div>
      {isExpanded && <RankingTimelinePanel entry={entry} />}
    </>
  );
};
