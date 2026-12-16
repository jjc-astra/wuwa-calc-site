import React from 'react';
import { RangeSlider } from '../common/RangeSlider';
import type { RangeValue } from '../common/RangeSlider';
import { SegmentedToggle, SegmentedMultiToggle } from '../common/SegmentedToggle';
import { ELEMENT_COLORS } from '../../utils/Common';
import { colorForLabel } from '../results/chartPalette';
import { ROTATION_TYPE_OPTIONS } from '../../data/rotationTypes';
import type { SavedRotationType } from '../../data/rotationTypes';
import { MAX_STARS } from '../../data/difficulty';
import { ELEMENTS } from '../../data/gameVocab';
import type { CastType, ElementName } from '../../data/gameVocab';

export type RankingElement = Exclude<ElementName, 'Physical'>;
export const RANKING_ELEMENTS: readonly RankingElement[] = ELEMENTS.filter((element): element is RankingElement => element !== 'Physical');
export const RANKING_DMG_CATEGORIES = ['Basic', 'Heavy', 'Skill', 'Liberation', 'Echo'] as const satisfies readonly CastType[];
export type RankingDmgCategory = typeof RANKING_DMG_CATEGORIES[number];

export interface RankingFilters {
  // [Main DPS, Sub DPS, Support]
  sequenceRanges: [RangeValue, RangeValue, RangeValue];
  // Per slot: signature (R1), else the unit's R0 weapon.
  signatures: [boolean, boolean, boolean];
  rotationStyle: 'any' | SavedRotationType;
  // In stars.
  difficulty: RangeValue;
  show: RankingShow;
  // Shown tag groups (a rotation's group is its worst tag, or clean).
  tagGroups: RankingTagGroup[];
  // All checked = no filter. Matched against the majority element/category.
  elements: RankingElement[];
  dmgCategories: RankingDmgCategory[];
}

// Best rotation: one per team and sequences. Meta team: one per Main DPS.
export type RankingShow = 'all' | 'bestRotation' | 'metaTeam';
export type RankingTagGroup = 'clean' | 'experimental' | 'legacy';

export const DEFAULT_RANKING_FILTERS: RankingFilters = {
  sequenceRanges: [
    { min: 0, max: 0 },
    { min: 0, max: 0 },
    { min: 0, max: 0 }
  ],
  signatures: [true, true, true],
  rotationStyle: 'any',
  difficulty: { min: 0, max: MAX_STARS },
  show: 'bestRotation',
  tagGroups: ['clean', 'experimental'],
  elements: [...RANKING_ELEMENTS],
  dmgCategories: [...RANKING_DMG_CATEGORIES]
};

const SLOT_LABELS = ['Main DPS', 'Sub DPS', 'Support'];

interface DmgTypeColumnProps<T extends string> {
  title: string;
  options: readonly T[];
  selected: T[];
  colorFor: (option: T) => string;
  onChange: (next: T[]) => void;
}

function DmgTypeColumn<T extends string>({ title, options, selected, colorFor, onChange }: DmgTypeColumnProps<T>) {
  const toggle = (option: T) => {
    onChange(selected.includes(option) ? selected.filter(o => o !== option) : [...selected, option]);
  };

  return (
    <div className="ranking-dmgtype-col">
      <div className="ranking-dmgtype-col-header">
        <span className="ranking-dmgtype-col-title caps-label">{title}</span>
        <div className="segmented-toggle" role="group" aria-label={`${title}: select all or none`}>
          <button type="button" className="segmented-toggle-btn" onClick={() => onChange([...options])}>All</button>
          <button type="button" className="segmented-toggle-btn" onClick={() => onChange([])}>None</button>
        </div>
      </div>
      {options.map(option => (
        <label
          key={option}
          className="ranking-dmgtype-checkbox-row"
          style={{ '--tag-color': colorFor(option) } as React.CSSProperties}
        >
          <span className="ranking-dmgtype-check-wrap">
            <input type="checkbox" checked={selected.includes(option)} onChange={() => toggle(option)} />
            <span className="ranking-dmgtype-check-visual" />
          </span>
          <span className="ranking-dmgtype-tag caps-tag pill-badge">{option}</span>
        </label>
      ))}
    </div>
  );
}

interface RankingFilterToolbarProps {
  filters: RankingFilters;
  onChange: (next: RankingFilters) => void;
}

export const SequenceRangeFilters: React.FC<RankingFilterToolbarProps> = ({ filters, onChange }) => {
  const updateSeq = (slotIdx: number, next: RangeValue) => {
    const ranges = [...filters.sequenceRanges] as RankingFilters['sequenceRanges'];
    ranges[slotIdx] = next;
    onChange({ ...filters, sequenceRanges: ranges });
  };
  const updateSignature = (slotIdx: number, next: boolean) =>
    onChange({ ...filters, signatures: filters.signatures.map((s, i) => (i === slotIdx ? next : s)) as RankingFilters['signatures'] });

  return (
    <>
      {SLOT_LABELS.map((label, i) => (
        <div key={label} className="ranking-seq-row">
          <span className="ranking-seq-row-label caps-label">{label}</span>
          <RangeSlider min={0} max={6} value={filters.sequenceRanges[i]} onChange={v => updateSeq(i, v)} />
          <SegmentedToggle
            ariaLabel={`${label} weapon`}
            value={filters.signatures[i] ? 'r1' : 'r0'}
            onChange={which => updateSignature(i, which === 'r1')}
            options={[
              { value: 'r0', label: 'R0', tooltip: 'Recalculated on the standard (non-signature) weapon' },
              { value: 'r1', label: 'R1', tooltip: 'Signature weapon' }
            ]}
          />
        </div>
      ))}
    </>
  );
};

export const RotationStyleToggle: React.FC<RankingFilterToolbarProps> = ({ filters, onChange }) => (
  <SegmentedToggle
    ariaLabel="Rotation style"
    value={filters.rotationStyle}
    onChange={rotationStyle => onChange({ ...filters, rotationStyle })}
    options={[
      { value: 'any', label: 'Any' },
      ...ROTATION_TYPE_OPTIONS
    ]}
  />
);

export const DifficultyFilter: React.FC<RankingFilterToolbarProps> = ({ filters, onChange }) => (
  <div className="ranking-seq-row">
    <span className="ranking-seq-row-label caps-label">Stars</span>
    <RangeSlider min={0} max={MAX_STARS} step={0.5} tickStep={1} value={filters.difficulty} onChange={difficulty => onChange({ ...filters, difficulty })} />
    <span className="ranking-difficulty-range">{filters.difficulty.min} to {filters.difficulty.max}★</span>
  </div>
);

export const ShowToggle: React.FC<RankingFilterToolbarProps> = ({ filters, onChange }) => (
  <SegmentedToggle
    ariaLabel="Rotations shown"
    value={filters.show}
    onChange={show => onChange({ ...filters, show })}
    options={[
      { value: 'all', label: 'All' },
      { value: 'bestRotation', label: 'Best Rotation', tooltip: 'The best rotation for each team' },
      { value: 'metaTeam', label: 'Meta Team', tooltip: 'The best team for each Main DPS' }
    ]}
  />
);

export const TagGroupToggle: React.FC<RankingFilterToolbarProps> = ({ filters, onChange }) => (
  <SegmentedMultiToggle
    ariaLabel="Rotation tags"
    values={filters.tagGroups}
    onChange={tagGroups => onChange({ ...filters, tagGroups })}
    options={[
      { value: 'clean', label: 'No Issues' },
      { value: 'experimental', label: 'Experimental' },
      { value: 'legacy', label: 'Legacy' }
    ]}
  />
);

export const RankingFilterToolbar: React.FC<RankingFilterToolbarProps> = ({ filters, onChange }) => {
  return (
    <div className="ranking-toolbar">
      <div className="panel-header-tiny">Sequence and Signature</div>
      <SequenceRangeFilters filters={filters} onChange={onChange} />

      <div className="panel-header-tiny">Rotation Type</div>
      <RotationStyleToggle filters={filters} onChange={onChange} />
      <ShowToggle filters={filters} onChange={onChange} />
      <TagGroupToggle filters={filters} onChange={onChange} />

      <div className="panel-header-tiny">Difficulty</div>
      <DifficultyFilter filters={filters} onChange={onChange} />

      <div className="panel-header-tiny">DMG Type</div>
      <div className="ranking-dmgtype-columns">
        <DmgTypeColumn
          title="Element"
          options={RANKING_ELEMENTS}
          selected={filters.elements}
          colorFor={el => ELEMENT_COLORS[el] || '#888888'}
          onChange={elements => onChange({ ...filters, elements })}
        />
        <DmgTypeColumn
          title="Category"
          options={RANKING_DMG_CATEGORIES}
          selected={filters.dmgCategories}
          colorFor={colorForLabel}
          onChange={dmgCategories => onChange({ ...filters, dmgCategories })}
        />
      </div>
    </div>
  );
};
