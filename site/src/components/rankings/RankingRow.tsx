import React, { useState } from 'react';
import { TeamPreview } from '../common/TeamPreview';
import { StackedContributionBar } from './StackedContributionBar';
import { DifficultyBar } from './DifficultyBar';
import { ActionsMenuButton } from '../common/ActionsMenuButton';
import { AvatarIcon } from '../common/AvatarIcon';
import { RouteLink } from '../common/RouteLink';
import { ArrowUpIcon, CalculatorIcon, GuideIcon, PinIcon } from '../common/icons';
import { IMAGE_FOLDERS } from '../../data/db';
import { RankingTimelinePanel } from './RankingTimelinePanel';
import { useRankedResults, rosterOf } from './useRankedResults';
import { loadSavedRotation } from '../../store/loadSavedRotation';
import { useComparisonStore } from '../../store/useComparisonStore';
import { DataLoader } from '../../utils/DataLoader';
import { rotationTypeKey, rotationTypeLabel } from '../../data/rotationTypes';
import { MAX_STARS, formatStars } from '../../data/difficulty';
import { DIFFICULTY_TAB, windowOfTab } from '../../data/rankingTabs';
import type { RankingTab } from '../../data/rankingTabs';
import type { RankingEntry } from '../../store/useRankingsStore';
import type { RankingTag, RotationIssues } from '../../types/results';
import { escapeHtml, tip, TooltipManager } from '../../utils/Common';
import { dpsFieldOf } from '../../data/dpsWindows';
import { calculatorPath, guidePath } from '../../config/routes';
import { goTo } from '../../hooks/useRoute';

/** Default / Optimized, with the rotation's difficulty once rated. */
export const RotationTypeBadge: React.FC<{ type: RankingEntry['rotationType']; difficulty?: RankingEntry['difficulty'] }> = ({ type, difficulty }) => (
  <span
    className={`ranking-row-type-badge caps-tag pill-badge outline-badge ranking-row-type-${rotationTypeKey(type)}`}
    {...(difficulty ? tip(`<div>Difficulty ${formatStars(difficulty.stars)} of ${MAX_STARS}</div><div>Hardest stretch ${formatStars(difficulty.peak)}</div>`) : {})}
  >
    {rotationTypeLabel(type, difficulty)}
  </span>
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
  // Null when outside the list (a pin the filters exclude).
  rank: number | null;
  entry: RankingEntry;
  activeTab: RankingTab;
  maxDps: number;
  // % label baseline instead of the top entry.
  baselineDps?: number;
  // Pin toggle over the rank number.
  pin?: { isPinned: boolean; onToggle: () => void };
  // The guide being viewed; its unit shows the rotation there instead of opening it.
  guide?: { unit: string; onShow: () => void };
}

/** One ranked rotation, expandable to its timeline. */
export const RankingRow: React.FC<RankingRowProps> = ({ rank, entry, activeTab, maxDps, baselineDps, pin, guide }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const activeWindow = windowOfTab(activeTab);
  const dps = entry.dpsStats[dpsFieldOf(activeWindow)] ?? 0;
  const widthPct = maxDps > 0 ? (dps / maxDps) * 100 : 0;
  const unitNames = entry.characters.filter(Boolean);
  const label = unitNames.join(' · ');
  const results = useRankedResults(entry);
  const forWindow = results?.results.contribution[activeWindow];
  const segments = forWindow?.team ?? [];
  const unitBreakdowns = results ? forWindow?.units ?? {} : null;

  // Guides open on this rotation.
  const guideLink = (name: string) => ({
    href: guidePath(name, entry.id, entry.r0Slots),
    ...(name === guide?.unit
      ? { tooltip: 'Show this rotation above', onNavigate: guide.onShow }
      : { tooltip: `Open ${name}'s guide with this team`, onNavigate: () => goTo(guidePath(name, entry.id, entry.r0Slots)) })
  });
  const mainLink = unitNames.length > 0 ? guideLink(guide?.unit ?? unitNames[0]) : null;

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
        className={`ranking-row ${isExpanded ? 'is-expanded' : ''} ${pin?.isPinned ? 'is-pinned' : ''}`}
        onClick={() => setIsExpanded(v => !v)}
      >
        <span className={`ranking-row-expand-icon ${isExpanded ? 'is-open' : ''}`}>▶</span>
        {pin ? (
          <button
            type="button"
            className="ranking-row-rank ranking-row-pin"
            aria-label={pin.isPinned ? 'Unpin rotation' : 'Pin rotation'}
            aria-pressed={pin.isPinned}
            onClick={e => { e.stopPropagation(); TooltipManager.hide(); pin.onToggle(); }}
            {...tip(pin.isPinned ? 'Unpin' : 'Pin to the top while you search')}
          >
            <span className="ranking-row-pin-rank">{rank ?? '–'}</span>
            <PinIcon size={16} />
          </button>
        ) : (
          <div className="ranking-row-rank">{rank}</div>
        )}
        <div className="ranking-row-icons" onClick={e => { if ((e.target as Element).closest('a')) e.stopPropagation(); }}>
          <TeamPreview team={rosterOf(entry, results)} showSets unitLink={guideLink} />
        </div>
        <div className="ranking-row-main">
          <div className="ranking-row-label-line">
            <span className="ranking-row-label">{label || 'Empty Team'}</span>
            <div className="ranking-row-badges">
              <RotationTypeBadge type={entry.rotationType} difficulty={entry.difficulty} />
              <RankingTagBadges tags={entry.tags} issues={results?.results.issues} />
              {results?.author && (
                <span className="ranking-row-author-badge caps-tag pill-badge outline-badge">By: {results.author}</span>
              )}
            </div>
          </div>
          {activeTab === DIFFICULTY_TAB ? (
            <DifficultyBar difficulty={entry.difficulty} dps={dps} />
          ) : (
            <StackedContributionBar
              segments={segments}
              unitNames={unitNames}
              unitBreakdowns={unitBreakdowns}
              widthPct={widthPct}
              dpsValue={dps}
              percentLabel={baselineDps ? (dps / baselineDps) * 100 : undefined}
            />
          )}
        </div>
        <div className="ranking-row-menu-wrap" onClick={e => e.stopPropagation()}>
          {mainLink && (
            <RouteLink
              className="ranking-row-menu-btn"
              aria-label={mainLink.tooltip}
              href={mainLink.href}
              onNavigate={() => { TooltipManager.hide(); mainLink.onNavigate(); }}
              {...tip(mainLink.tooltip)}
            >
              {guide ? <ArrowUpIcon size={18} /> : <GuideIcon size={18} />}
            </RouteLink>
          )}
          <ActionsMenuButton
            triggerClassName="ranking-row-menu-btn"
            iconSize={20}
            items={[
              { key: 'open-in-calculator', label: 'Open in Rotation Calculator', icon: <CalculatorIcon size={14} />, onClick: handleOpenInCalculator },
              { key: 'pin-to-comparison', label: 'Pin to Comparison', icon: <PinIcon size={14} />, onClick: handlePinToComparison },
              ...unitNames.filter(name => name !== guide?.unit).map((name, i) => ({
                key: `guide-${name}`,
                label: `Open ${name} Guide`,
                icon: <AvatarIcon name={name} folder={IMAGE_FOLDERS.CHARACTERS} />,
                onClick: guideLink(name).onNavigate,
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
