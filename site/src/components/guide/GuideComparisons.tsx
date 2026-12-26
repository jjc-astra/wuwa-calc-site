// Team, Sequence, Weapon and Echo comparisons.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ComparisonTable } from './ComparisonTable';
import type { ComparisonRow } from './ComparisonTable';
import { RangeSlider } from '../common/RangeSlider';
import { IconSelect } from '../common/IconSelect';
import { SegmentedToggle } from '../common/SegmentedToggle';
import type { RangeValue } from '../common/RangeSlider';
import { tip } from '../../utils/Common';
import { IMAGE_FOLDERS } from '../../data/db';
import { ROTATION_TYPE_LABELS, rotationTypeKey, rotationTypeLabel } from '../../data/rotationTypes';
import { formatStars } from '../../data/difficulty';
import { metricValue, rankEndpoints, weaponsForUnit } from './guideModel';
import { selectableOptions } from '../../utils/selectableContent';
import type { GuideJob, GuideEntry, GuideTeamGroup, GuideMeasure, GuideScope, SequenceDef, WeaponDef, EchoDef, EchoSetDef, EchoBuild, EchoCompare, TeamDef } from './guideModel';
import type { GuideSummaries } from './useGuideCalc';

interface SectionProps {
  unit: string;
  measure: GuideMeasure;
  summaries: GuideSummaries;
}

// 31,239 -> "31.2k"
const formatShort = (v: number): string =>
  v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v));

const scopeLabel = (scope: GuideScope) => (scope === 'team' ? 'Team' : 'Personal');

const rowValue = (summaries: GuideSummaries, job: GuideJob, unit: string, measure: GuideMeasure) => {
  const summary = summaries.get(job.key);
  return summary ? metricValue(summary, unit, measure) : undefined;
};

// --- Teams --------------------------------------------------------------------------------

const PAGE_SIZE = 10;

const starsRange = (stars: number[]): string => {
  const [low, high] = [formatStars(Math.min(...stars)), formatStars(Math.max(...stars))];
  return low === high ? low : `${low} → ${high}`;
};

/** Each team's ranked rotations, as saved in Rankings: nothing is calculated here. */
/**
 * Rows the card has room for in a column of set height, leaving some for Show More when they don't all fit.
 * PAGE_SIZE when the column grows with its cards instead.
 */
function useFittingRows(cardRef: React.RefObject<HTMLDivElement | null>, rowCount: number): number {
  const [fit, setFit] = useState(PAGE_SIZE);
  const footerHeight = useRef(0);
  const measure = useCallback(() => {
    const card = cardRef.current;
    const table = card?.querySelector('.guide-cmp-table');
    const row = table?.querySelector('.guide-cmp-row > span');
    const column = card?.parentElement;
    if (!card || !table || !row || !column?.lastElementChild) return;
    if (getComputedStyle(table).overflowY !== 'auto') return setFit(PAGE_SIZE);
    const cardBottom = card.getBoundingClientRect().bottom;
    const padding = parseFloat(getComputedStyle(card).paddingBottom);
    const cardsBelow = column.lastElementChild.getBoundingClientRect().bottom - cardBottom;
    const { top, bottom: tableBottom } = table.getBoundingClientRect();
    const room = column.getBoundingClientRect().bottom - cardsBelow - padding - top;
    if (card.querySelector('.ranking-pagination')) footerHeight.current = cardBottom - padding - tableBottom;
    const rowsIn = (height: number) => Math.max(1, Math.floor((height + 1) / row.getBoundingClientRect().height));
    setFit(rowCount <= rowsIn(room) ? rowCount : rowsIn(room - footerHeight.current));
  }, [cardRef, rowCount]);
  // Before paint, and again once Show More's height is known.
  useLayoutEffect(measure);
  useEffect(() => {
    const column = cardRef.current?.parentElement;
    if (!column) return;
    const observer = new ResizeObserver(measure);
    observer.observe(column);
    return () => observer.disconnect();
  }, [cardRef, measure]);
  return fit;
}

export const TeamComparison: React.FC<Pick<SectionProps, 'unit' | 'measure'> & {
  defs: TeamDef[];
  // May be above S0, so not listed itself.
  selected: GuideEntry;
  selectedTeam: string;
  onSelect: (group: GuideTeamGroup, entry: GuideEntry) => void;
}> = ({ unit, measure, defs, selected, selectedTeam, onSelect }) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const [extra, setExtra] = useState(0);
  const shown = useFittingRows(cardRef, defs.length) + extra;
  const valueOf = (entry: GuideEntry) => metricValue(entry.saved ?? undefined, unit, measure);
  const best = (row: ComparisonRow) => { const [v] = row.values; return (Array.isArray(v) ? v[1] : v) ?? -1; };
  const bestFirst = (a: ComparisonRow, b: ComparisonRow) => best(b) - best(a);

  const rows = defs.map((def): ComparisonRow => {
    const rotations = def.rotations.map(({ entry, detail }): ComparisonRow => ({
      key: entry.id,
      label: ROTATION_TYPE_LABELS[rotationTypeKey(entry.rotationType)],
      labelTooltip: detail || undefined,
      values: [valueOf(entry)],
      tag: entry.difficulty && formatStars(entry.difficulty.stars),
      isSelected: entry.id === selected.id
    })).sort(bestFirst);
    const team = { label: def.label, labelTooltip: def.label, isSelected: def.key === selectedTeam };
    if (rotations.length === 1) {
      const [{ entry, detail }] = def.rotations;
      return { ...rotations[0], ...team, tag: rotationTypeLabel(entry.rotationType, entry.difficulty), tagTooltip: detail || undefined };
    }
    const values = rotations.map(r => r.values[0]).filter(v => typeof v === 'number');
    const stars = def.rotations.flatMap(({ entry }) => (entry.difficulty ? [entry.difficulty.stars] : []));
    return {
      ...team,
      key: def.key,
      values: [values.length > 0 ? [Math.min(...values), Math.max(...values)] : null],
      tag: stars.length > 0 ? starsRange(stars) : undefined,
      tagTooltip: `${rotations.length} rotations`,
      children: rotations
    };
  }).sort(bestFirst);
  // An unlisted selection compares against its team's best S0 rotation, else the top team.
  const isListed = defs.some(def => def.rotations.some(({ entry }) => entry.id === selected.id));
  const baselineRow = rows.find(row => row.isSelected) ?? rows[0];
  const baseline = isListed ? valueOf(selected) : baselineRow && best(baselineRow);
  // The selected team stays in view.
  const selectedIsPastEnd = rows.findIndex(row => row.isSelected) >= shown;
  const visible = rows.filter((row, i) => i < (selectedIsPastEnd ? shown - 1 : shown) || row.isSelected);

  return (
    <div ref={cardRef} className="results-card guide-cmp-card guide-team-cmp">
      <div className="results-card-header">
        <span {...tip('S0 results from Rankings, at each rotation\'s own weapons')}>Team Comparison</span>
      </div>
      <ComparisonTable
        columns={[{ label: scopeLabel(measure.scope) }]}
        rows={visible}
        unitLabel={measure.metric.toUpperCase()}
        baseline={baseline}
        onSelectRow={key => {
          const picked = defs.flatMap(d => d.rotations).find(({ entry }) => entry.id === key);
          if (picked) onSelect(picked.group, picked.entry);
        }}
      />
      {rows.length > visible.length && (
        <div className="ranking-pagination">
          <button type="button" className="base-btn text-xs" onClick={() => setExtra(n => n + PAGE_SIZE)}>
            Show More ({rows.length - visible.length} left)
          </button>
        </div>
      )}
    </div>
  );
};

// --- Sequences ----------------------------------------------------------------------------

export const SequenceComparison: React.FC<SectionProps & { defs: SequenceDef[]; selected: number; onSelect: (seq: number) => void }> = ({
  unit, measure, summaries, defs, selected, onSelect
}) => {
  const s0Job = defs[0]?.job;
  const baselineJob = defs.find(def => def.sequence === selected)?.job;
  const rows: ComparisonRow[] = defs.map(def => {
    const rotationChanged = def.job.entry.id !== s0Job?.entry.id;
    return {
      key: String(def.sequence),
      label: `S${def.sequence}`,
      values: [rowValue(summaries, def.job, unit, measure)],
      tag: rotationChanged ? `S${def.rotationSequence} rotation` : undefined,
      tagTooltip: rotationChanged ? `Uses the rotation submitted for S${def.rotationSequence}, not the S0 one` : undefined,
      isSelected: def.sequence === selected,
      error: summaries.error(def.job.key)
    };
  });

  return (
    <div className="results-card guide-cmp-card">
      <div className="results-card-header"><span>Sequence Value</span></div>
      <ComparisonTable
        columns={[{ label: scopeLabel(measure.scope) }]}
        rows={rows}
        unitLabel={measure.metric.toUpperCase()}
        baseline={baselineJob ? rowValue(summaries, baselineJob, unit, measure) : undefined}
        onSelectRow={key => onSelect(Number(key))}
      />
    </div>
  );
};

// --- Weapons ------------------------------------------------------------------------------

export const WeaponComparison: React.FC<SectionProps & {
  defs: WeaponDef[];
  baselineJob: GuideJob;
  selectedWeapon: string;
  rankRange: RangeValue;
  onRankRangeChange: (range: RangeValue) => void;
  onSelect: (weapon: string) => void;
  onAdd: (weapon: string) => void;
  onRemove: (weapon: string) => void;
}> = ({ unit, measure, summaries, defs, baselineJob, selectedWeapon, rankRange, onRankRangeChange, onSelect, onAdd, onRemove }) => {
  const ranks = rankEndpoints(rankRange);
  const addOptions = selectableOptions('weapon', weaponsForUnit(unit)).map(opt =>
    defs.some(d => d.weapon === opt.value) ? { ...opt, disabled: true, disabledTooltip: 'Already in the comparison' } : opt
  );

  const rows: ComparisonRow[] = defs
    .map(def => ({
      key: def.weapon,
      label: def.weapon,
      icon: { name: def.weapon, folder: IMAGE_FOLDERS.WEAPONS, rect: true },
      values: def.jobs.map(({ job }) => rowValue(summaries, job, unit, measure)),
      tag: def.isR0 ? 'R0' : undefined,
      tagTooltip: def.isR0 ? `${unit}'s default non-signature weapon` : undefined,
      isSelected: def.weapon === selectedWeapon,
      removable: def.removable,
      error: def.jobs.map(({ job }) => summaries.error(job.key)).find(Boolean)
    }))
    // Best at top rank first; pending last.
    .sort((a, b) => (b.values[b.values.length - 1] ?? -1) - (a.values[a.values.length - 1] ?? -1));

  return (
    <div className="results-card guide-cmp-card">
      <div className="results-card-header">
        <span>Weapon Comparison</span>
      </div>
      <div className="guide-cmp-controls">
        <div className="guide-cmp-rank-range">
          <span className="form-label caps-label">Ranks</span>
          <RangeSlider min={1} max={5} value={rankRange} onChange={onRankRangeChange} />
        </div>
        <div className="guide-cmp-add mech-add-row">
          <span className="form-label caps-label">Add Weapon</span>
          <IconSelect
            value=""
            options={addOptions}
            onChange={onAdd}
            iconFolder={IMAGE_FOLDERS.WEAPONS}
            iconShape="rect"
            placeholder="Weapon"
            className="base-btn mech-add-icon-btn"
            triggerContent="+"
            triggerTooltip="Add a weapon to compare"
          />
        </div>
      </div>
      <ComparisonTable
        columns={ranks.map(rank => ({ label: `R${rank}` }))}
        rows={rows}
        unitLabel={measure.metric.toUpperCase()}
        baseline={rowValue(summaries, baselineJob, unit, measure)}
        onSelectRow={onSelect}
        onRemoveRow={onRemove}
        formatValue={formatShort}
      />
    </div>
  );
};

// --- Echoes -------------------------------------------------------------------------------

export const EchoComparison: React.FC<SectionProps & {
  defs: EchoDef[];
  setDefs: EchoSetDef[];
  baselineJob: GuideJob;
  compare: EchoCompare;
  onCompareChange: (compare: EchoCompare) => void;
  onSelectEcho: (build: EchoBuild) => void;
  onSelectSet: (signature: string) => void;
}> = ({ unit, measure, summaries, defs, setDefs, baselineJob, compare, onCompareChange, onSelectEcho, onSelectSet }) => {
  const statRows: ComparisonRow[] = defs.map(def => ({
    key: def.variant.key,
    label: def.variant.label,
    values: [rowValue(summaries, def.job, unit, measure)],
    isSelected: def.isCurrent,
    error: summaries.error(def.job.key)
  }));
  const setRows: ComparisonRow[] = setDefs.map(def => ({
    key: def.key,
    label: def.label,
    labelTooltip: def.detail,
    icon: def.mainSet ? { name: def.mainSet, folder: IMAGE_FOLDERS.ECHO_SETS } : undefined,
    values: [rowValue(summaries, def.job, unit, measure)],
    isSelected: def.isCurrent,
    error: summaries.error(def.job.key)
  }));

  const table = (rows: ComparisonRow[], onSelectRow: (key: string) => void) => (
    <ComparisonTable
      columns={[{ label: scopeLabel(measure.scope) }]}
      rows={rows}
      unitLabel={measure.metric.toUpperCase()}
      baseline={rowValue(summaries, baselineJob, unit, measure)}
      onSelectRow={onSelectRow}
    />
  );
  const selectEcho = (key: string) => {
    const def = defs.find(d => d.variant.key === key);
    if (def) onSelectEcho({ layout: def.variant.layout, mainStats: def.variant.mainStats });
  };
  const selectSet = (key: string) => {
    const def = setDefs.find(d => d.key === key);
    if (def) onSelectSet(def.signature);
  };

  return (
    <div className="results-card guide-cmp-card">
      <div className="results-card-header">
        <span>Echo Build Comparison</span>
        <div className="results-card-header-controls">
          <SegmentedToggle
            ariaLabel="Echo main stats compared"
            value={compare}
            onChange={onCompareChange}
            options={[
              { value: 'threeCost', label: '3-Cost', tooltip: 'Compare layouts and 3-cost main stats' },
              { value: 'fourCost', label: '4-Cost', tooltip: 'Compare the 4-cost main stat: Crit Rate, Crit DMG or the scaling stat' }
            ]}
          />
        </div>
      </div>
      {setRows.length === 0 ? table(statRows, selectEcho) : (
        <div className="guide-pair">
          <div>
            <div className="guide-cmp-subheading caps-label">Main Stats</div>
            {table(statRows, selectEcho)}
          </div>
          <div>
            <div className="guide-cmp-subheading caps-label">Echo Sets</div>
            {table(setRows, selectSet)}
          </div>
        </div>
      )}
    </div>
  );
};
