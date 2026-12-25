// Results panel shapes.

import type { Frames } from '../utils/Frames';
import type { DpsWindowKey } from '../data/dpsWindows';
import type { PressStyle } from '../data/difficulty';
import type { TeamSlot, EnemyStats } from './index';

export type { DpsWindowKey };

export interface DpsStats {
  openerDps: number | null;
  firstLoopDps: number | null;
  avgLoopDps: number | null;
  twoMinDps: number;
}

export interface DmgOverTimePoint {
  t: Frames;
  dmg: number;
  // Character name or status label; matches TeamDmgSlice.label.
  label?: string;
  // Source move (actionId); groups a bar's hits.
  move?: string;
}

export interface DmgOverTimeSeries {
  label: string;
  points: DmgOverTimePoint[];
  bossMaxHp: number;
  killTime: Frames | null;
  // Nominal window length; sizes the x-axis.
  windowEnd: Frames;
  // Game-clock start, for windows plotted on the game clock (Ending); else 0.
  windowStart?: Frames;
}

export interface SubstatWorthValues {
  min: number;
  max: number;
  default: number;
}

export interface SubstatWorthDirection {
  // % of team 2-min damage.
  team: SubstatWorthValues;
  // % of this unit's 2-min damage.
  personal: SubstatWorthValues;
}

export interface SubstatWorthRow {
  substat: string;
  min: number;
  max: number;
  default: number;
  // minus: losing a roll; plus: gaining one.
  minus: SubstatWorthDirection;
  plus: SubstatWorthDirection;
}

export interface CastTypeSlice {
  castType: string;
  dmg: number;
}

export interface TeamDmgSlice {
  label: string;
  dmg: number;
}

export interface ContributionForWindow {
  team: TeamDmgSlice[];
  units: Record<string, CastTypeSlice[]>;
  // On-field seconds per unit, the waits between moves, and the window length.
  fieldTime?: Record<string, number>;
  waitTime?: number;
  duration?: number;
}

// Per DPS window, plus the Ending Rotation when there is one.
export type DmgOverTimeSet = Record<DpsWindowKey, DmgOverTimeSeries> & { ending?: DmgOverTimeSeries };

/** How hard a run is to play, before the DPS lost to slower reactions (logic/difficulty). */
export interface DifficultyScore {
  score: number;
  // The hardest stretch on its own.
  peakScore: number;
}

/** A part of the 2-minute run, from `t` (game seconds) to the next one's. */
export interface RunPhase {
  t: number;
  // Opener, First Loop, Loop N or Ending.
  label: string;
  // Numbered when the loop has several.
  subLoop?: number;
}

/** A rated run with what its chart shows. `t`, `seconds` and the zone are game time; `real` counts cutscenes too. */
export interface DifficultyRun extends DifficultyScore {
  seconds: number;
  line: Array<{ t: number; real: number; score: number }>;
  peakZone: { start: number; end: number };
  // Who takes the field, when.
  field: Array<{ t: number; unit: string }>;
  presses: Array<{ real: number; style: PressStyle }>;
  // None without a loop.
  phases?: RunPhase[];
}

/** A ranked rotation's rating. */
export interface RankedDifficulty {
  stars: number;
  peak: number;
  // Share of the 2-minute DPS lost with slower reactions.
  reactionLoss: number;
}

export interface RotationResults {
  dpsStats: DpsStats;
  dmgOverTimeSeries: DmgOverTimeSet;
  contribution: Record<DpsWindowKey, ContributionForWindow>;
  // Null when skipped.
  substatWorth: Record<string, SubstatWorthRow[]> | null;
  energyRequirements?: Record<string, EnergyRequirement>;
  // Missing from results saved before it was added.
  difficulty?: DifficultyRun;
}

// Energy Regen needed for every Energy-spending cast; set by the bottleneck cast.
export interface EnergyRequirement {
  // Gear ER % (before buffs). null: unreachable at any ER.
  required: number | null;
  current: number;
  // Lowest ER with buffs, over the unit's Energy gains.
  buffed: number;
  // `segment`: Opener, Loop N or Ending.
  bottleneck: { action: string; time: number; segment: string } | null;
}

// What Results panels read; the chart series is optional.
export type PanelResults = Omit<RotationResults, 'dmgOverTimeSeries'> & Partial<Pick<RotationResults, 'dmgOverTimeSeries'>>;

// A run's errors and its non-cooldown warnings.
export interface RotationIssues {
  errors: string[];
  warnings: string[];
}

// DPS, contribution, required Energy Regen and difficulty only.
export type RotationSummary = Pick<RotationResults, 'dpsStats' | 'contribution' | 'energyRequirements'> & { issues?: RotationIssues; difficulty?: DifficultyScore };

// --- Saved rotation / results files (data repo: character_results/) ---

export type RotationType = 'default' | 'optimized' | null;

export interface RotationSettings {
  startEnergy?: boolean;
  startConcerto?: boolean;
  endingRotationEnabled?: boolean;
  endRotationStartsEarlier?: boolean;
  // Difficulty runs only; never saved.
  reactionScale?: number;
}

export interface CalcInput {
  rotation: any[];
  team: TeamSlot[];
  settings: RotationSettings;
  enemy: EnemyStats;
}

// rotations/<name>.json
export interface RotationFile extends CalcInput {
  format: 2;
  // Hash of rotation, team, settings, enemy; links results files.
  hash: string;
  author?: string;
  rotationType?: RotationType;
}

// results/<name>.json, generated from rotations/<name>.json by scripts/recalc-results.mjs.
export interface ResultsFile {
  format: 2;
  hash: string;
  // Recommended substats, weapon at R1, default target.
  build: 'default';
  author?: string;
  rotationType?: RotationType;
  team: TeamSlot[];
  enemy: EnemyStats;
  results: Omit<RotationSummary, 'difficulty'> & { difficulty?: RankedDifficulty };
}

export type RosterSlot = Pick<TeamSlot, 'character' | 'sequence' | 'weapon' | 'rank' | 'mainSet' | 'subSet' | 'subSet2a' | 'subSet2b' | 'mainEcho' | 'layout'>;

// Dominant element and DMG Type over 2 minutes; null when none.
export interface RankingMajority {
  element: string | null;
  category: string | null;
}

// experimental: warnings other than cooldown waits (check in game). legacy: errors (broken by later changes).
export type RankingTag = 'experimental' | 'legacy';

// One index.json entry: only what search, filters and sort read.
export interface RankingIndexEntry {
  id: string;
  rotationFile: string;
  hash: string;
  rotationType: RotationType;
  // [main DPS, sub DPS, support]; '' for empty.
  characters: string[];
  sequences: number[];
  dpsStats: DpsStats;
  majority: RankingMajority;
  tags?: RankingTag[];
  difficulty?: Pick<RankedDifficulty, 'stars' | 'peak'>;
}
