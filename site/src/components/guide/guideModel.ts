// Character Guide: groups Rankings results for a character and builds sequence/weapon/echo variants.
import { DataLoader, hasFreeSequences } from '../../utils/DataLoader';
import { isSelectableContent } from '../../utils/selectableContent';
import { teamCharacters } from '../../utils/TeamUtils';
import { wornSets } from '../../utils/rotationExport';
import { dpsFieldOf } from '../../data/dpsWindows';
import { rotationTypeKey } from '../../data/rotationTypes';
import { SIM_CONSTANTS, STAT_NAME_MAP, costsForLayout, mainStatOptionsFor } from '../../data/db';
import { selfStatsReadBy } from '../../logic/MechanicOwners';
import { calculateEchoStatsForSlot, r0WeaponFor, recommendedBuildFor } from '../../store/useRosterStore';
import type { RankingEntry } from '../../store/useRankingsStore';
import type { RankedRun } from '../../utils/DataLoader';
import type { RotationSummary, RosterSlot, DpsWindowKey } from '../../types/results';
import type { TeamSlot } from '../../types';
import type { RangeValue } from '../common/RangeSlider';


// --- Team groups ---------------------------------------------------------------------------

// A ranking entry with its run and full team loaded. `saved`: its ranked results, if they're from this run.
export type GuideEntry = RankingEntry & { run: RankedRun; team: TeamSlot[]; saved: RotationSummary | null };

// One team composition + rotation style, at one or more sequences.
export interface GuideTeamGroup {
  key: string;
  label: string;
  characters: string[];
  rotationType: RankingEntry['rotationType'];
  entries: GuideEntry[];
}

const groupKeyOf = (entry: RankingEntry): string =>
  `${entry.characters.join('|')}#${rotationTypeKey(entry.rotationType)}`;

export function groupTeams(entries: GuideEntry[], character: string): GuideTeamGroup[] {
  const groups = new Map<string, GuideTeamGroup>();
  for (const entry of entries) {
    if (!entry.team.some(s => s.character === character)) continue;
    const key = groupKeyOf(entry);
    let group = groups.get(key);
    if (!group) {
      const characters = teamCharacters(entry.team);
      group = { key, label: characters.join(' · '), characters, rotationType: entry.rotationType, entries: [] };
      groups.set(key, group);
    }
    group.entries.push(entry);
  }
  // Best S0 DPS first.
  return Array.from(groups.values()).sort((a, b) => entryDps(pickS0Entry(b)) - entryDps(pickS0Entry(a)));
}

const entryDps = (entry: RankingEntry): number => entry.dpsStats[dpsFieldOf('twoMin')] ?? 0;

const slotCounts = (character: string | undefined): boolean => !!character && !hasFreeSequences(character);

// Every counted slot's submitted sequence is within the selection.
const entryFits = (e: GuideEntry, sequences: number[]): boolean =>
  e.team.every((s, i) => !slotCounts(s.character) || (e.sequences[i] ?? 0) <= (sequences[i] ?? 0));

// Some submission fits the config's sequences; teams that need more are hidden.
const groupFits = (group: GuideTeamGroup, config: GuideConfig): boolean =>
  group.entries.some(e => entryFits(e, config.slots.map(s => s.sequence)));

// Highest-sequence submission not exceeding the selection (fallback: lowest).
// Ties: more slots submitted with the selected weapons, then the picked rotation, then higher DPS.
function pickRotationEntry(group: GuideTeamGroup, sequences: number[], weapons: string[] = [], pickedId?: string): GuideEntry {
  const seqSum = (e: GuideEntry) => e.team.reduce((sum, s, i) => sum + (slotCounts(s.character) ? e.sequences[i] ?? 0 : 0), 0);
  const weaponMatches = (e: GuideEntry) => e.team.filter((s, i) => s.character && s.weapon === weapons[i]).length;
  const fits = group.entries.filter(e => entryFits(e, sequences));
  const direction = fits.length > 0 ? 1 : -1;
  return (fits.length > 0 ? fits : group.entries).reduce((best, e) => {
    const diff = direction * (seqSum(e) - seqSum(best)) || weaponMatches(e) - weaponMatches(best)
      || Number(e.id === pickedId) - Number(best.id === pickedId);
    return diff > 0 || (diff === 0 && entryDps(e) > entryDps(best)) ? e : best;
  });
}

const pickS0Entry = (group: GuideTeamGroup): GuideEntry => pickRotationEntry(group, []);

// --- Config (what the selectors pick) -----------------------------------------------------

export interface EchoBuild {
  layout: string;
  mainStats: string[];
}

export interface GuideSlotChoice {
  sequence: number;
  weapon: string;
  rank: number;
  // Replaces layout and main stats; substats stay.
  echo?: EchoBuild;
  setSignature?: string;
}

export interface GuideConfig {
  groupKey: string;
  // The rotation picked, when the group has several.
  entryId?: string;
  // Indexed by team slot.
  slots: GuideSlotChoice[];
}

// S0R1 for 5-stars; 4-stars and Rover keep their submitted sequence.
function s0r1Config(group: GuideTeamGroup, entry: GuideEntry): GuideConfig {
  return {
    groupKey: group.key,
    entryId: entry.id,
    slots: entry.team.map(slot => ({
      sequence: slot.character && hasFreeSequences(slot.character) ? Number(slot.sequence) || 0 : 0,
      weapon: slot.weapon,
      rank: DataLoader.weaponDB[slot.weapon]?.rarity === 5 ? 1 : Number(slot.rank) || 1
    }))
  };
}

// Without a Default rotation: the best under the first of these stars that has one.
const OPTIMIZED_STAR_LIMITS = [2, 2.5];

/** Best Default rotation at S0R1, else the best easy enough Optimized one, else the easiest. */
export function defaultConfig(groups: GuideTeamGroup[]): GuideConfig | null {
  const all = groups.flatMap(group => group.entries.map(entry => ({ group, entry, stars: entry.difficulty?.stars ?? Infinity })));
  const atS0 = all.filter(({ group, entry }) => entryFits(entry, s0r1Config(group, entry).slots.map(s => s.sequence)));
  const pool = (atS0.length > 0 ? atS0 : all).sort((a, b) => entryDps(b.entry) - entryDps(a.entry));
  const pick = pool.find(({ group }) => rotationTypeKey(group.rotationType) === 'default')
    ?? OPTIMIZED_STAR_LIMITS.map(limit => pool.find(({ stars }) => stars < limit)).find(Boolean)
    ?? pool.reduce<typeof pool[number] | undefined>((best, c) => (!best || c.stars < best.stars ? c : best), undefined);
  return pick ? s0r1Config(pick.group, pick.entry) : null;
}

// A ranking entry's own investment, with r0Slots on their R0 weapon.
export const configFromEntry = (group: GuideTeamGroup, entry: GuideEntry, r0Slots: number[] = []): GuideConfig => ({
  groupKey: group.key,
  entryId: entry.id,
  slots: entry.team.map((slot, i) => ({
    sequence: Number(slot.sequence) || 0,
    weapon: (r0Slots.includes(i) && slot.character && r0WeaponFor(slot.character, slot.mode)) || slot.weapon,
    rank: Number(slot.rank) || 1,
    setSignature: slot.character ? setSignatureOf(slot) : undefined
  }))
});

export const findGroupFor = (groups: GuideTeamGroup[], entry: RankingEntry): GuideTeamGroup | undefined =>
  groups.find(g => g.key === groupKeyOf(entry));

// --- Calc jobs ----------------------------------------------------------------------------

export interface GuideJob {
  // Identifies the calc; identical teams share one run.
  key: string;
  entry: GuideEntry;
  team: TeamSlot[];
  // Set when the team isn't the ranked one: its Energy Regen is refitted. True slots keep their main stats.
  refit?: boolean[];
}

// An entry's team with the selection applied.
function buildTeam(entry: GuideEntry, slots: GuideSlotChoice[]): TeamSlot[] {
  return entry.run.team.map((slot, i) => {
    const choice = slots[i];
    if (!slot.character || !choice) return slot;
    const next = { ...slot, sequence: choice.sequence, weapon: choice.weapon, rank: choice.rank };
    return choice.echo ? applyEchoBuild(next, choice.echo) : next;
  });
}

const investmentOf = (team: TeamSlot[]): string =>
  JSON.stringify(team.map(s => [s.character, s.sequence, s.weapon, s.rank, s.layout, s.echoes.map(e => e.mainStat)]));

function makeJob(entry: GuideEntry, slots: GuideSlotChoice[]): GuideJob {
  const team = buildTeam(entry, slots);
  const investment = investmentOf(team);
  const refit = investment === investmentOf(entry.run.team) ? undefined : slots.map(slot => !!slot.echo);
  return { key: `${entry.id}::${investment}${refit ? `::${JSON.stringify(refit)}` : ''}`, entry, team, refit };
}

// Set build key: worn sets plus main echo (picks the main set leaves unworn don't count).
const setSignatureOf = (slot: RosterSlot): string => {
  const worn = wornSets(slot);
  return [worn.mainSet, worn.subSet, worn.subSet2a, worn.subSet2b, slot.mainEcho].join('|');
};

function jobForConfig(group: GuideTeamGroup, config: GuideConfig): GuideJob {
  const withSets = group.entries.filter(e =>
    config.slots.every((s, i) => !s.setSignature || setSignatureOf(e.team[i]) === s.setSignature));
  const entry = pickRotationEntry({ ...group, entries: withSets.length > 0 ? withSets : group.entries }, config.slots.map(s => s.sequence), config.slots.map(s => s.weapon), config.entryId);
  return makeJob(entry, config.slots);
}

// --- Metrics ------------------------------------------------------------------------------

export type GuideMetric = 'dps' | 'dpr';
export type GuideScope = 'personal' | 'team';

/** What the comparisons show: DPS or DPR, team or personal, over a DPS window. */
export interface GuideMeasure {
  metric: GuideMetric;
  scope: GuideScope;
  window: DpsWindowKey;
}

// Over `window`. DPS: team per second, personal per own on-field second. DPR: damage dealt in the window (Avg Loop: per loop).
export function metricValue(summary: RotationSummary | undefined, unit: string, { metric, scope, window }: GuideMeasure): number | null {
  if (!summary) return null;
  const teamDps = summary.dpsStats[dpsFieldOf(window)];
  if (teamDps === null) return null;
  if (metric === 'dps' && scope === 'team') return teamDps;
  const { team, fieldTime } = summary.contribution[window];
  if (metric === 'dpr') return scope === 'team' ? team.reduce((sum, s) => sum + s.dmg, 0) : team.find(s => s.label === unit)?.dmg ?? 0;
  const seconds = fieldTime?.[unit] ?? 0;
  return seconds > 0 ? (team.find(s => s.label === unit)?.dmg ?? 0) / seconds : null;
}

// --- Echo variants ------------------------------------------------------------------------

const SHORT_STAT: Record<string, string> = {
  'CR Rate': 'CR', 'CR DMG': 'CD', 'ATK %': 'ATK', 'HP %': 'HP', 'DEF %': 'DEF', 'ER %': 'ER', 'Healing Bonus': 'Heal'
};
const shortStat = (stat: string): string => SHORT_STAT[stat] ?? (stat.endsWith(' DMG') ? 'Ele' : stat);

export interface EchoVariant extends EchoBuild {
  key: string;
  label: string;
}

// 3-cost main stats the kit scales with. Needs mechanics loaded.
function kitScaledMainStats(character: string): string[] {
  const read = selfStatsReadBy(character);
  return mainStatOptionsFor(3).filter(stat => read.has(STAT_NAME_MAP[stat]));
}

/** Which main stats the echo build comparison varies. */
export type EchoCompare = 'threeCost' | 'fourCost';

const SCALAR_STATS = ['ATK %', 'HP %', 'DEF %'];

// The unit's scaling stat: its default build's 1-cost pick, else the submitted 1-cost.
function scalarStatOf(slot: TeamSlot): string {
  const costs = costsForLayout(slot.layout);
  const known = recommendedBuildFor(slot.character, slot.mode)?.mainStats?.cost1?.[0];
  if (SCALAR_STATS.includes(known)) return known;
  return slot.echoes.find((_, i) => costs[i] === 1)?.mainStat || 'ATK %';
}

// Three-cost: the standard builds
// - 43311 with each 3-cost pair (element, scalar, kit stats)
// - 44111 with the other crit stat
// - 41111
// Four-cost: the current build with the first 4-cost on each crit stat and the scalar.
function echoVariants(slot: TeamSlot, compare: EchoCompare): EchoVariant[] {
  const scalar = scalarStatOf(slot);
  const first4 = slot.echoes[0]?.mainStat || 'CR DMG';
  let variants: Array<[string, string[], string]>;
  if (compare === 'fourCost') {
    variants = ['CR Rate', 'CR DMG', scalar].map(stat => [slot.layout, [stat, ...slot.echoes.slice(1).map(e => e.mainStat)], stat]);
  } else {
    const element = DataLoader.characterDB[slot.character]?.element;
    const otherCrit = first4 === 'CR Rate' ? 'CR DMG' : 'CR Rate';
    const threeCost = [...new Set([`${element} DMG`, scalar, ...kitScaledMainStats(slot.character)])];
    const label = (layout: string, pair: string[]) => `${layout.replace(/ /g, '')} (${pair.map(shortStat).join('/')})`;
    variants = [
      ...threeCost.flatMap((a, i) => threeCost.slice(i).map(b =>
        ['4 3 3 1 1', [first4, a, b, scalar, scalar], label('4 3 3 1 1', [a, b])] as [string, string[], string])),
      ['4 4 1 1 1', [first4, otherCrit, scalar, scalar, scalar], label('4 4 1 1 1', [first4, otherCrit])],
      ['4 1 1 1 1', [first4, scalar, scalar, scalar, scalar], label('4 1 1 1 1', [scalar, scalar])]
    ];
  }

  const seen = new Set<string>();
  return variants
    .filter(([layout, mains]) => {
      // Skip stats this cost can't roll.
      const valid = costsForLayout(layout).every((cost, i) => mainStatOptionsFor(cost).includes(mains[i]));
      const key = `${layout}|${mains.join(',')}`;
      if (!valid || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(([layout, mains, label]) => ({ key: `${layout}|${mains.join(',')}`, label, layout, mainStats: mains }));
}

const echoVariantKeyOf = (slot: TeamSlot): string => `${slot.layout}|${slot.echoes.map(e => e.mainStat).join(',')}`;

// Swaps layout and main stats, keeping substats.
function applyEchoBuild(slot: TeamSlot, build: EchoBuild): TeamSlot {
  const next: TeamSlot = {
    ...slot,
    layout: build.layout,
    echoes: slot.echoes.map((echo, i) => ({ ...echo, mainStat: build.mainStats[i] }))
  };
  next.echoStats = calculateEchoStatsForSlot(next);
  return next;
}

// Every weapon of the unit's type.
export const weaponsForUnit = (character: string): string[] =>
  DataLoader.weaponsByType[DataLoader.characterDB[character]?.weaponType] || [];

// Calculable weapons only.
const weaponOptionsFor = (character: string): string[] =>
  weaponsForUnit(character).filter(w => isSelectableContent('weapon', w));

// --- Comparison rows ----------------------------------------------------------------------

const withSlot = (config: GuideConfig, unitIdx: number, patch: Partial<GuideConfig['slots'][number]>): GuideConfig => ({
  ...config,
  slots: config.slots.map((s, i) => (i === unitIdx ? { ...s, ...patch } : s))
});

export interface TeamDef {
  key: string;
  label: string;
  // Every ranked rotation of the team, any style.
  rotations: Array<{ entry: GuideEntry; group: GuideTeamGroup; detail: string }>;
}

/** The unit's teams with their ranked rotations. */
export function teamDefs(groups: GuideTeamGroup[]): TeamDef[] {
  const teams = new Map<string, GuideTeamGroup[]>();
  groups.forEach(group => teams.set(group.label, [...(teams.get(group.label) ?? []), group]));
  return Array.from(teams, ([label, styles]) => {
    const all = styles.flatMap(group => group.entries.map(entry => ({ entry, group })));
    // Slots whose set build isn't the same in every rotation.
    const varied = all[0].entry.team.map((_, i) => new Set(all.map(({ entry }) => setSignatureOf(entry.team[i]))).size > 1);
    return {
      key: label,
      label,
      rotations: all.map(rotation => ({
        ...rotation,
        detail: rotation.entry.team
          .flatMap((slot, i) => [
            ...(slotCounts(slot.character) && rotation.entry.sequences[i] ? [`${slot.character} S${rotation.entry.sequences[i]}`] : []),
            ...(slot.character && varied[i] ? [`${slot.character}: ${setDetailOf(slot)}`] : [])
          ])
          .join(' · ')
      }))
    };
  });
}

export interface SequenceDef {
  sequence: number;
  job: GuideJob;
  // Sequence of the submitted rotation used.
  rotationSequence: number;
}

function sequenceDefs(group: GuideTeamGroup, config: GuideConfig, unitIdx: number): SequenceDef[] {
  return Array.from({ length: SIM_CONSTANTS.MAX_SEQUENCE + 1 }, (_, sequence) => withSlot(config, unitIdx, { sequence }))
    .filter(c => groupFits(group, c))
    .map(c => {
      const job = jobForConfig(group, c);
      return { sequence: c.slots[unitIdx].sequence, job, rotationSequence: job.entry.sequences[unitIdx] ?? 0 };
    });
}

export interface WeaponDef {
  weapon: string;
  removable: boolean;
  // The unit's default non-signature weapon.
  isR0: boolean;
  jobs: Array<{ rank: number; job: GuideJob }>;
}

export const rankEndpoints = (range: RangeValue): number[] => (range.min === range.max ? [range.min] : [range.min, range.max]);

// Team's weapon, the unit's R0 weapon, then added ones, then the selected one.
function weaponDefs(group: GuideTeamGroup, config: GuideConfig, unitIdx: number, unit: string, ranks: number[], added: string[]): WeaponDef[] {
  const baseSlot = pickS0Entry(group).team[unitIdx];
  const base = baseSlot.weapon;
  const selected = config.slots[unitIdx].weapon;
  const options = new Set(weaponOptionsFor(unit));
  const r0 = r0WeaponFor(unit, baseSlot.mode);
  const prefilled = [base, ...(r0 && options.has(r0) ? [r0] : [])];
  const weapons = [...new Set([...prefilled, ...added.filter(w => options.has(w)), selected])];
  return weapons.map(weapon => ({
    weapon,
    removable: !prefilled.includes(weapon) && weapon !== selected,
    isR0: weapon === r0,
    jobs: ranks.map(rank => ({ rank, job: jobForConfig(group, withSlot(config, unitIdx, { weapon, rank })) }))
  }));
}

export interface EchoDef {
  variant: EchoVariant;
  job: GuideJob;
  isCurrent: boolean;
}

function echoDefs(group: GuideTeamGroup, config: GuideConfig, unitIdx: number, selectedJob: GuideJob, compare: EchoCompare): EchoDef[] {
  const slot = selectedJob.team[unitIdx];
  const currentKey = echoVariantKeyOf(slot);
  const defs: EchoDef[] = echoVariants(slot, compare).map(variant => ({
    variant,
    job: jobForConfig(group, withSlot(config, unitIdx, { echo: { layout: variant.layout, mainStats: variant.mainStats } })),
    isCurrent: variant.key === currentKey
  }));
  // Non-standard submitted build gets its own row.
  if (!defs.some(d => d.isCurrent)) {
    defs.unshift({
      variant: { key: currentKey, label: 'Submitted build', layout: slot.layout, mainStats: slot.echoes.map(e => e.mainStat) },
      job: selectedJob,
      isCurrent: true
    });
  }
  return defs;
}

// --- Echo set variants --------------------------------------------------------------------

const setNameOf = (slot: RosterSlot): string => Object.values(wornSets(slot)).filter(Boolean).join(' + ') || 'No set';

const setDetailOf = (slot: RosterSlot): string => [setNameOf(slot), slot.mainEcho].filter(Boolean).join(', ');

export interface SetBuildOption {
  signature: string;
  label: string;
  detail: string;
  mainSet: string;
}

// Submitted set builds for a slot, in order.
export function setBuildOptions(group: GuideTeamGroup, unitIdx: number): SetBuildOption[] {
  const bySignature = new Map<string, SetBuildOption>();
  for (const entry of group.entries) {
    const slot = entry.team[unitIdx];
    const signature = setSignatureOf(slot);
    if (bySignature.has(signature)) continue;
    const label = setNameOf(slot);
    bySignature.set(signature, { signature, label, detail: [label, slot.mainEcho].filter(Boolean).join(' · '), mainSet: slot.mainSet });
  }
  const options = Array.from(bySignature.values());
  const labelCounts = new Map<string, number>();
  options.forEach(o => labelCounts.set(o.label, (labelCounts.get(o.label) || 0) + 1));
  options.forEach(o => { if ((labelCounts.get(o.label) || 0) > 1) o.label = o.detail; });
  return options;
}

export const setSignatureOfJob = (job: GuideJob, unitIdx: number): string => setSignatureOf(job.team[unitIdx]);

export interface EchoSetDef extends SetBuildOption {
  key: string;
  job: GuideJob;
  isCurrent: boolean;
}

// One row per submitted set build; empty if only one.
function echoSetDefs(group: GuideTeamGroup, config: GuideConfig, unitIdx: number, selectedJob: GuideJob): EchoSetDef[] {
  const options = setBuildOptions(group, unitIdx);
  if (options.length < 2) return [];

  const currentSignature = setSignatureOfJob(selectedJob, unitIdx);
  return options
    .map(option => {
      const isCurrent = option.signature === currentSignature;
      const job = isCurrent ? selectedJob : jobForConfig(group, withSlot(config, unitIdx, { setSignature: option.signature }));
      return { ...option, key: `set:${option.signature}`, job, isCurrent };
    })
    .sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
}

// --- Views --------------------------------------------------------------------------------

export const FULL_RANK_RANGE: RangeValue = { min: 1, max: SIM_CONSTANTS.MAX_RANK };

// A guide view: selected config and comparison rows.
export interface GuideView {
  unitIdx: number;
  selectedJob: GuideJob;
  seqDefs: SequenceDef[];
  weapDefs: WeaponDef[];
  echoDefList: EchoDef[];
  setDefList: EchoSetDef[];
  // All jobs, in priority order.
  jobs: GuideJob[];
}

// Null when the character isn't on the team.
export function guideView(
  group: GuideTeamGroup, config: GuideConfig, character: string, rankRange: RangeValue, addedWeapons: string[], echoCompare: EchoCompare
): GuideView | null {
  const unitIdx = group.entries[0].team.findIndex(s => s.character === character);
  if (unitIdx < 0) return null;
  const selectedJob = jobForConfig(group, config);
  const seqDefs = sequenceDefs(group, config, unitIdx);
  const weapDefs = weaponDefs(group, config, unitIdx, character, rankEndpoints(rankRange), addedWeapons);
  const echoDefList = echoDefs(group, config, unitIdx, selectedJob, echoCompare);
  const setDefList = echoSetDefs(group, config, unitIdx, selectedJob);
  return {
    unitIdx, selectedJob, seqDefs, weapDefs, echoDefList, setDefList,
    jobs: [
      selectedJob,
      ...seqDefs.map(d => d.job),
      ...echoDefList.map(d => d.job),
      ...setDefList.map(d => d.job),
      ...weapDefs.flatMap(d => d.jobs.map(j => j.job))
    ]
  };
}

export const isValidConfig = (config: GuideConfig, groups: GuideTeamGroup[]): boolean => {
  const group = groups.find(g => g.key === config.groupKey);
  return !!group && config.slots.length === group.entries[0].team.length && groupFits(group, config);
};
