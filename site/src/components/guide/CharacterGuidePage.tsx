// Character Guide: Team, Invest and Play for a character, then the details and rankings.
import React, { useEffect, useMemo, useState } from 'react';
import { RotationTypeBadge, RankingTagBadges } from '../rankings/RankingRow';
import { useRankedResults } from '../rankings/useRankedResults';
import { useRankingsStore } from '../../store/useRankingsStore';
import type { RankingEntry } from '../../store/useRankingsStore';
import { DataLoader } from '../../utils/DataLoader';
import { charThemeVars, tip, TooltipManager } from '../../utils/Common';
import { IMAGE_FOLDERS, SIM_CONSTANTS } from '../../data/db';
import { guidePath, linkedRotation, viewPath } from '../../config/routes';
import { goTo } from '../../hooks/useRoute';
import { AvatarIcon } from '../common/AvatarIcon';
import { RouteLink } from '../common/RouteLink';
import { CalculatorIcon, RankingsIcon } from '../common/icons';
import { LibraryCard, LibrarySection, LibrarySearchInput, matchesLibrarySearch } from '../common/LibraryGrid';
import { IconSelect } from '../common/IconSelect';
import { Dropdown } from '../common/Dropdown';
import { SegmentedToggle } from '../common/SegmentedToggle';
import type { RangeValue } from '../common/RangeSlider';
import { ResultsSourceContext } from '../results/ResultsSource';
import type { ResultsSource } from '../results/ResultsSource';
import { DpsPanel } from '../results/DpsPanel';
import { DifficultyPanel } from '../results/DifficultyPanel';
import { TeamContributionPanel } from '../results/TeamContributionPanel';
import { RotationTimePanel } from '../results/RotationTimePanel';
import { SubstatWorthChart } from '../results/SubstatWorthChart';
import { DpsWindowSelect } from '../results/DpsWindowSelect';
import type { DpsWindowKey, EnergyRequirement } from '../../types/results';
import { formatStars } from '../../data/difficulty';
import { RotationTimeline } from '../timeline/RotationTimeline';
import { GuideRankings } from './GuideRankings';
import { EchoStatsPanel } from './EchoStatsPanel';
import { MoveListPanel } from './MoveListPanel';
import { TeamComparison, SequenceComparison, WeaponComparison, EchoComparison } from './GuideComparisons';
import {
  FULL_RANK_RANGE, groupTeams, defaultConfig, configFromEntry, findGroupFor, weaponsForUnit,
  guideView, teamDefs, isValidConfig, setBuildOptions, setSignatureOfJob
} from './guideModel';
import { useGuideSelectionStore } from '../../store/useGuideSelectionStore';
import { openInCalculator } from '../../store/loadSavedRotation';
import { selectableOptions } from '../../utils/selectableContent';
import { teamCharacters } from '../../utils/TeamUtils';
import type { GuideSelection } from '../../store/useGuideSelectionStore';
import type { GuideConfig, GuideJob, GuideMetric, GuideScope, GuideTeamGroup, GuideEntry, EchoCompare } from './guideModel';
import { useGuideFullCalc, useGuideSummaries, useGuideEntries, useGuideCache } from './useGuideCalc';
import { warmWorkerPool } from '../../workers/calcWorkerClient';
import { useRankedCharacters } from './useRankedCharacters';

interface CharacterGuidePageProps {
  character?: string;
}

export const CharacterGuidePage: React.FC<CharacterGuidePageProps> = ({ character }) => {
  const { status, entries, error, rankedCharacters } = useRankedCharacters();
  // Warm workers while a character is picked.
  useEffect(() => warmWorkerPool(), []);

  if (!character) return <GuideLibrary status={status} error={error} rankedCharacters={rankedCharacters} />;

  return (
    <div className="guide-page">
      <div className="guide-page-body">
        {status === 'error' && <div className="results-empty">Failed to load rankings: {error}</div>}
        {status !== 'ready' && status !== 'error' && <div className="results-empty">Loading rankings...</div>}
        {status === 'ready' && <GuideBody key={character} character={character} entries={entries} />}
      </div>
    </div>
  );
};

interface GuideLibraryProps {
  status: string;
  error: string | null;
  rankedCharacters: Set<string>;
}

// Ranked characters first; the rest are dimmed.
const GuideLibrary: React.FC<GuideLibraryProps> = ({ status, error, rankedCharacters }) => {
  const [search, setSearch] = useState('');
  const matches = Object.keys(DataLoader.characterDB).filter(name => matchesLibrarySearch(name, search));
  const sections = [
    { title: 'Characters', isRanked: true, characters: matches.filter(name => rankedCharacters.has(name)) },
    { title: 'Not Ranked Yet', isRanked: false, characters: matches.filter(name => !rankedCharacters.has(name)) }
  ];

  return (
    <div className="guide-page">
      <LibrarySearchInput value={search} onChange={setSearch} placeholder="Search Characters..." />
      <div className="guide-library-scroll">
        {status === 'error' && <div className="results-empty">Failed to load rankings: {error}</div>}
        {status !== 'ready' && status !== 'error' && <div className="results-empty">Loading rankings...</div>}
        {status === 'ready' && sections.map(({ title, isRanked, characters }) => characters.length > 0 && (
          <LibrarySection key={title} title={title}>
            {characters.map(name => (
              <LibraryCard
                key={name}
                itemName={name}
                imgFolder={IMAGE_FOLDERS.CHARACTERS}
                rarity={DataLoader.characterDB[name]?.rarity || 5}
                dimmed={!isRanked}
                dimmedTooltip="No ranked rotations yet"
                onClick={() => { if (isRanked) goTo(guidePath(name)); }}
              />
            ))}
          </LibrarySection>
        ))}
      </div>
    </div>
  );
};

interface GuideBodyProps {
  character: string;
  entries: RankingEntry[];
}

const GuideBody: React.FC<GuideBodyProps> = ({ character, entries }) => {
  const guideEntries = useGuideEntries(entries, character);
  if (guideEntries.status === 'loading') return <div className="results-empty">Loading rotations...</div>;
  return <GuideContent character={character} entries={entries} guideEntries={guideEntries.entries} />;
};

interface GuideContentProps extends GuideBodyProps {
  guideEntries: GuideEntry[];
}

const GuideContent: React.FC<GuideContentProps> = ({ character, entries, guideEntries }) => {
  const groups = useMemo(() => groupTeams(guideEntries, character), [guideEntries, character]);
  const defaultCfg = useMemo(() => defaultConfig(groups), [groups]);
  // Reopen the last selection.
  const saved = useGuideSelectionStore(s => s.selections[character]);
  const setSelection = useGuideSelectionStore(s => s.setSelection);
  const [linkedConfig] = useState(() => {
    const { id, r0Slots } = linkedRotation(window.location.search);
    const linked = guideEntries.find(e => e.id === id);
    const linkedGroup = linked && findGroupFor(groups, linked);
    return linked && linkedGroup ? configFromEntry(linkedGroup, linked, r0Slots) : null;
  });
  const [selection, setSelectionState] = useState<GuideSelection>(() => ({
    config: linkedConfig ?? (saved?.config && isValidConfig(saved.config, groups) ? saved.config : null),
    rankRange: saved?.rankRange ?? FULL_RANK_RANGE,
    addedWeapons: saved?.addedWeapons ?? [],
    showInputs: saved?.showInputs ?? false
  }));
  const updateSelection = (patch: Partial<GuideSelection>) => {
    const next = { ...selection, ...patch };
    setSelectionState(next);
    setSelection(character, next);
  };
  // A linked rotation applies once, then later picks take over.
  useEffect(() => {
    if (linkedConfig) setSelection(character, selection);
    if (window.location.search) history.replaceState(null, '', window.location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { config: picked, rankRange } = selection;
  const addedWeapons = useMemo(() => selection.addedWeapons ?? [], [selection.addedWeapons]);
  const setPicked = (config: GuideConfig | null) => updateSelection({ config });
  const setRankRange = (range: RangeValue) => updateSelection({ rankRange: range });
  const showInputs = selection.showInputs ?? false;
  const setShowInputs = (show: boolean) => updateSelection({ showInputs: show });
  const [metric, setMetric] = useState<GuideMetric>('dps');
  const [scope, setScope] = useState<GuideScope>('team');
  const [dpsWindow, setDpsWindow] = useState<DpsWindowKey>('twoMin');
  const [echoCompare, setEchoCompare] = useState<EchoCompare>('threeCost');
  const measure = { metric, scope, window: dpsWindow };

  // A team that needs a higher sequence than the pick falls back to the default.
  const config = picked && isValidConfig(picked, groups) ? picked : defaultCfg;
  const group = config ? groups.find(g => g.key === config.groupKey) : undefined;
  const defaultGroup = defaultCfg ? groups.find(g => g.key === defaultCfg.groupKey) : undefined;

  const view = useMemo(
    () => (group && config ? guideView(group, config, character, rankRange, addedWeapons, echoCompare) : null),
    [group, config, character, rankRange, addedWeapons, echoCompare]
  );
  const defaultView = useMemo(
    () => (defaultGroup && defaultCfg ? guideView(defaultGroup, defaultCfg, character, FULL_RANK_RANGE, addedWeapons, echoCompare) : null),
    [defaultGroup, defaultCfg, character, addedWeapons, echoCompare]
  );
  const selectedJob = view?.selectedJob ?? null;
  const defaultJob = defaultView?.selectedJob ?? null;

  const teamDefList = useMemo(() => teamDefs(groups), [groups]);
  const teamCount = new Set(groups.map(g => g.label)).size;
  // Shown view first, then the default view (also the Rankings baseline).
  const allJobs = useMemo(() => [...(view?.jobs ?? []), ...(defaultView?.jobs ?? [])], [view, defaultView]);

  const isDefaultConfig = selectedJob?.key === defaultJob?.key;
  const cacheReady = useGuideCache(character, guideEntries, allJobs);

  // Before useGuideSummaries.
  const full = useGuideFullCalc(cacheReady ? selectedJob : null);
  const summaries = useGuideSummaries(cacheReady ? allJobs : []);

  if (!group || !config || !view || !selectedJob) {
    return <div className="results-empty">No ranked rotations include {character} yet.</div>;
  }
  const { unitIdx, seqDefs, weapDefs, echoDefList, setDefList } = view;

  const updateSlot = (slotIdx: number, patch: Partial<GuideConfig['slots'][number]>) =>
    setPicked({ ...config, slots: config.slots.map((s, i) => (i === slotIdx ? { ...s, ...patch } : s)) });

  const showEntry = (entry: RankingEntry) => {
    const guideEntry = guideEntries.find(e => e.id === entry.id);
    const entryGroup = findGroupFor(groups, entry);
    if (entryGroup && guideEntry) setPicked(configFromEntry(entryGroup, guideEntry, entry.r0Slots));
    document.querySelector('.guide-page-body')?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // A teammate's guide, on this same team and investment.
  const openTeammate = (name: string) => {
    const theirs = useGuideSelectionStore.getState().selections[name];
    setSelection(name, { ...theirs, rankRange: theirs?.rankRange ?? FULL_RANK_RANGE, config });
    goTo(guidePath(name));
  };

  const openRankings = () => {
    useRankingsStore.setState({ searchTags: [{ character, slot: null }], page: 1 });
    goTo(viewPath('rankings'));
  };

  const isLoading = full.status === 'loading';
  const { run, substatRun } = full;
  const moves = full.timings ?? run;
  const sourceOf = (shown: typeof full.preview, isStale: boolean): ResultsSource => ({
    results: shown?.results ?? null, units: teamCharacters(shown?.team ?? []), isStale, pinned: null, allowPin: false, allowSubstatToggle: false, scope
  });
  const source = sourceOf(full.preview ?? run, isLoading && !full.preview);

  return (
    <>
      <div className="guide-hero" style={charThemeVars(DataLoader.characterDB[character]) as React.CSSProperties}>
        <AvatarIcon name={character} folder={IMAGE_FOLDERS.CHARACTERS} className="avatar-lg" />
        <div className="guide-hero-text">
          <h2>{character}</h2>
          <span className="text-dim">
            {DataLoader.characterDB[character]?.element} · {DataLoader.characterDB[character]?.weaponType} · {teamCount} ranked team{teamCount === 1 ? '' : 's'}
          </span>
        </div>
        {summaries.pending > 0 && (
          <span className="guide-progress">Calculating {summaries.total - summaries.pending} / {summaries.total}</span>
        )}
        <HeroStats
          dps={source.results?.dpsStats.twoMinDps}
          stars={selectedJob.entry.difficulty?.stars}
          energy={source.results?.energyRequirements?.[character]}
          isStale={source.isStale}
        />
        <div className="guide-hero-actions">
          <RouteLink className="base-btn text-xs" href={guidePath()} onNavigate={() => goTo(guidePath())}>Back to Library</RouteLink>
          <RouteLink className="base-btn text-xs" href={viewPath('rankings')} onNavigate={openRankings}>
            <RankingsIcon size={14} /> View in Rankings
          </RouteLink>
        </div>
      </div>

      {full.status === 'error' && <div className="results-empty">Calculation failed: {full.error}</div>}
      {!source.results && isLoading && <div className="results-empty">Calculating rotation...</div>}

      <ResultsSourceContext.Provider value={source}>
        <div className="guide-grid">
          <StepHeading step="team" title="1. Team" note="Who to play with" />
          <div className="guide-column is-team">
            <TeamComparison
              unit={character}
              measure={measure}
              defs={teamDefList}
              selected={selectedJob.entry}
              selectedTeam={group.label}
              onSelect={(entryGroup, entry) => setPicked(configFromEntry(entryGroup, entry))}
            />
            <GuideConfigPanel
              group={group}
              config={config}
              unit={character}
              onOpenTeammate={openTeammate}
              selectedJob={selectedJob}
              isDefault={isDefaultConfig}
              onSlotChange={updateSlot}
              onReset={() => setPicked(null)}
            />
          </div>

          <StepHeading step="invest" title="2. Invest" note="What to equip and upgrade">
            <SegmentedToggle
              ariaLabel="Comparison scope"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'personal', label: 'Personal' },
                { value: 'team', label: 'Team' }
              ]}
            />
            <SegmentedToggle
              ariaLabel="Comparison metric"
              value={metric}
              onChange={setMetric}
              options={[
                { value: 'dps', label: 'DPS' },
                { value: 'dpr', label: 'DPR' }
              ]}
            />
            <DpsWindowSelect value={dpsWindow} onChange={setDpsWindow} />
          </StepHeading>
          <div className="guide-invest-pair">
            <SequenceComparison
              unit={character}
              measure={measure}
              summaries={summaries}
              defs={seqDefs}
              selected={config.slots[unitIdx].sequence}
              onSelect={sequence => updateSlot(unitIdx, { sequence })}
            />
            <WeaponComparison
              unit={character}
              measure={measure}
              summaries={summaries}
              defs={weapDefs}
              baselineJob={selectedJob}
              selectedWeapon={config.slots[unitIdx].weapon}
              rankRange={rankRange}
              onRankRangeChange={setRankRange}
              onSelect={weapon => updateSlot(unitIdx, { weapon })}
              onAdd={weapon => updateSelection({ addedWeapons: [...addedWeapons.filter(w => w !== weapon), weapon] })}
              onRemove={weapon => updateSelection({ addedWeapons: addedWeapons.filter(w => w !== weapon) })}
            />
          </div>
          <EchoStatsPanel slot={(full.status === 'ready' && run ? run.team : selectedJob.team)[unitIdx]} />
          <div className="guide-invest-pair is-echoes">
            <EchoComparison
              unit={character}
              measure={measure}
              summaries={summaries}
              defs={echoDefList}
              compare={echoCompare}
              onCompareChange={setEchoCompare}
              setDefs={setDefList}
              baselineJob={selectedJob}
              onSelectEcho={echo => updateSlot(unitIdx, { echo })}
              onSelectSet={setSignature => updateSlot(unitIdx, { setSignature })}
            />
            {substatRun && (
              <ResultsSourceContext.Provider value={sourceOf(substatRun, isLoading || substatRun !== run)}>
                <SubstatWorthChart />
              </ResultsSourceContext.Provider>
            )}
          </div>

          <StepHeading step="play" title="3. Play" note="What to press">
            <button
              type="button"
              className="base-btn text-xs guide-icon-btn"
              disabled={!run || isLoading}
              onClick={() => { if (run) openInCalculator({ ...selectedJob.entry.run, team: run.team }); }}
            >
              <CalculatorIcon size={14} /> Open in Calculator
            </button>
          </StepHeading>
          {moves && (
            <div className="guide-column is-play">
              <MoveListPanel unit={character} mainDps={selectedJob.team[0].character} evaluatedRows={moves.evaluatedRows} loopStartIndex={moves.loopStartIndex} isStale={isLoading && !full.timings} />
            </div>
          )}
        </div>

        {source.results && (
          <div className="guide-grid guide-details">
            <StepHeading step="details" title="Details" note="Why the number is what it is" />
            {run && (
              <div className="guide-section guide-timeline">
                <div className="guide-section-header">
                  <div className="panel-header-main">Timeline</div>
                  <label className="toolbar-toggle-label">
                    <input type="checkbox" checked={showInputs} onChange={e => setShowInputs(e.target.checked)} /> Show Inputs
                  </label>
                </div>
                <div className={`results-card guide-timeline-card ${isLoading ? 'is-stale' : ''}`}>
                  <RotationTimeline
                    evaluatedRows={run.evaluatedRows}
                    team={run.team}
                    loopStartIndex={run.loopStartIndex}
                    showInputs={showInputs}
                  />
                </div>
              </div>
            )}
            <GuideDifficulty entry={selectedJob.entry} />
            <RotationTimePanel />
            <DpsPanel />
            <TeamContributionPanel />
          </div>
        )}
      </ResultsSourceContext.Provider>

      <GuideRankings
        unit={character}
        entries={entries}
        baseline={defaultJob ? summaries.get(defaultJob.key) : undefined}
        onShowInGuide={showEntry}
      />
    </>
  );
};

const HeroStats: React.FC<{ dps?: number; stars?: number; energy?: EnergyRequirement; isStale: boolean }> = ({ dps, stars, energy, isStale }) => (
  <div className={`guide-hero-stats ${isStale ? 'is-stale' : ''}`}>
    <div><b>{dps === undefined ? '—' : Math.round(dps).toLocaleString()}</b><span>2-Min DPS</span></div>
    <div><b>{stars === undefined ? '—' : formatStars(stars)}</b><span>Difficulty</span></div>
    <div><b>{typeof energy?.required === 'number' ? `${energy.required.toFixed(1)}%` : '—'}</b><span>ER Needed</span></div>
  </div>
);

const StepHeading: React.FC<{ step: string; title: string; note: string; children?: React.ReactNode }> = ({ step, title, note, children }) => (
  <div className={`guide-step-heading is-${step}`}>
    <h3>{title}</h3>
    <span className="guide-step-note">{note}</span>
    {children && <div className="guide-step-controls">{children}</div>}
  </div>
);

const GuideDifficulty: React.FC<{ entry: RankingEntry }> = ({ entry }) => (
  <DifficultyPanel ranked={useRankedResults(entry)?.results.difficulty} />
);

interface GuideConfigPanelProps {
  group: GuideTeamGroup;
  config: GuideConfig;
  unit: string;
  onOpenTeammate: (name: string) => void;
  selectedJob: GuideJob;
  isDefault: boolean;
  onSlotChange: (slotIdx: number, patch: Partial<GuideConfig['slots'][number]>) => void;
  onReset: () => void;
}

const SEQUENCE_OPTIONS = Array.from({ length: SIM_CONSTANTS.MAX_SEQUENCE + 1 }, (_, s) => ({ value: String(s), label: `S${s}` }));
const RANK_OPTIONS = Array.from({ length: SIM_CONSTANTS.MAX_RANK }, (_, r) => ({ value: String(r + 1), label: `R${r + 1}` }));

// The selected team's investment.
const GuideConfigPanel: React.FC<GuideConfigPanelProps> = ({ group, config, unit, onOpenTeammate, selectedJob, isDefault, onSlotChange, onReset }) => {
  const team = group.entries[0].team;
  const results = useRankedResults(selectedJob.entry);

  return (
    <div className="results-card guide-config">
      <div className="results-card-header">
        <span>Team Setup</span>
        <div className="results-card-header-controls">
          <RotationTypeBadge type={group.rotationType} difficulty={selectedJob.entry.difficulty} />
          <RankingTagBadges tags={selectedJob.entry.tags} issues={results?.results.issues} />
          {!isDefault && <button type="button" className="base-btn text-xs guide-reset-btn" onClick={onReset}>Reset</button>}
        </div>
      </div>

      <div className="guide-config-slots">
        {team.map((slot, i) => {
          // Empty slots show like the Rankings preview: '?' and locked.
          const isEmpty = !slot.character;
          const choice = config.slots[i];
          const setOptions = setBuildOptions(group, i);
          const currentSet = setOptions.find(o => o.signature === setSignatureOfJob(selectedJob, i));
          return (
            <div key={i} className="guide-config-slot" style={charThemeVars(isEmpty ? undefined : DataLoader.characterDB[slot.character]) as React.CSSProperties}>
              <div className="guide-config-slot-unit">
                {isEmpty || slot.character === unit ? (
                  <span className="guide-config-slot-link" {...tip(slot.character || 'No Character')}>
                    <AvatarIcon name={slot.character} folder={IMAGE_FOLDERS.CHARACTERS} className="avatar-sm" />
                    <span className="guide-config-slot-name">{slot.character || 'No Character'}</span>
                  </span>
                ) : (
                  <RouteLink
                    className="guide-config-slot-link"
                    href={guidePath(slot.character, selectedJob.entry.id)}
                    onNavigate={() => { TooltipManager.hide(); onOpenTeammate(slot.character!); }}
                    {...tip(`Open ${slot.character}'s guide with this team`)}
                  >
                    <AvatarIcon name={slot.character} folder={IMAGE_FOLDERS.CHARACTERS} className="avatar-sm" />
                    <span className="guide-config-slot-name">{slot.character}</span>
                  </RouteLink>
                )}
                <Dropdown
                  className="base-select text-xs guide-mini-select"
                  value={String(choice.sequence)}
                  options={SEQUENCE_OPTIONS}
                  onChange={v => onSlotChange(i, { sequence: Number(v) })}
                  disabled={isEmpty}
                />
              </div>
              <div className="guide-config-slot-weapon">
                <AvatarIcon name={choice.weapon} folder={IMAGE_FOLDERS.WEAPONS} className="avatar-sm avatar-rect" />
                <IconSelect
                  value={choice.weapon}
                  options={selectableOptions('weapon', weaponsForUnit(slot.character))}
                  onChange={weapon => onSlotChange(i, { weapon })}
                  iconFolder={IMAGE_FOLDERS.WEAPONS}
                  iconShape="rect"
                  placeholder="Weapon"
                  className="base-select text-xs"
                  disabled={isEmpty}
                />
              </div>
              <Dropdown
                className="base-select text-xs guide-mini-select"
                value={String(choice.rank)}
                options={RANK_OPTIONS}
                onChange={v => onSlotChange(i, { rank: Number(v) })}
                disabled={isEmpty}
              />
              {/* Submitted set builds only. */}
              <IconSelect
                value={currentSet?.signature ?? ''}
                options={setOptions.map(o => ({ value: o.signature, label: o.label, icon: o.mainSet }))}
                onChange={setSignature => onSlotChange(i, { setSignature })}
                iconFolder={IMAGE_FOLDERS.ECHO_SETS}
                iconShape="circle"
                placeholder="Echo Set"
                className="base-select guide-set-select"
                disabled={setOptions.length < 2}
                triggerContent={<AvatarIcon name={currentSet?.mainSet ?? ''} folder={IMAGE_FOLDERS.ECHO_SETS} className="avatar-sm" />}
                triggerTooltip={currentSet?.detail ?? 'Echo Set'}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};
