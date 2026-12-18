// Builds the exported rotation file, and the ranked results scripts/recalc-results.mjs generates from it.
import { recommendedBuildFor } from '../store/useRosterStore';
import { runOnDefaultBuilds } from './energyBuild';
import { runSummaryCalculation } from '../workers/runFullCalculation';
import { difficultyStars, reactionLossOf } from '../logic/difficulty';
import { DIFFICULTY } from '../data/difficulty';
import type { TeamSlot } from '../types';
import type { RotationFile, ResultsFile, RotationType, RotationSummary, RankedDifficulty, CalcInput } from '../types/results';
import type { SavedRotationType } from '../data/rotationTypes';
import { defaultEnemyStats } from '../data/db';
import { CommonUtils, sha256Hex } from './Common';
import { SLOT_SET_FIELDS } from './TeamUtils';
import { DataLoader } from './DataLoader';
import { MechanicKey } from './MechanicKey';

interface ExportOptions {
  author: string;
  rotationType: RotationType;
}

// Sync with the data repo's generate-rankings-index.mjs.
async function hashRotationInputs({ rotation, team, settings, enemy }: CalcInput): Promise<string> {
  return (await sha256Hex(JSON.stringify({ rotation, team, settings, enemy }))).slice(0, 16);
}

type SetFields = Partial<Pick<TeamSlot, typeof SLOT_SET_FIELDS[number]>>;

/**
 * The sets a slot actually wears, per field: those resolveSetPieceCounts gives pieces. A 5pc main
 * set leaves any extra-set picks still on the slot unworn.
 */
export function wornSets(slot: SetFields): Record<typeof SLOT_SET_FIELDS[number], string> {
  const sets = { mainSet: slot.mainSet || '', subSet: slot.subSet || '', subSet2a: slot.subSet2a || '', subSet2b: slot.subSet2b || '' };
  const pieces = DataLoader.resolveSetPieceCounts(sets);
  return { ...sets, ...Object.fromEntries(SLOT_SET_FIELDS.filter(field => pieces[field] === 0).map(field => [field, ''])) };
}

// Initials of a slot's worn sets ("SSD+VT+RSM") when they differ from its recommended build's.
export function nonDefaultSetTag(slot: TeamSlot): string {
  const build = slot.character ? recommendedBuildFor(slot.character, slot.mode) : undefined;
  if (!build) return '';
  const worn = wornSets(slot);
  const recommended = wornSets(build);
  if (SLOT_SET_FIELDS.every(field => worn[field] === recommended[field])) return '';
  return SLOT_SET_FIELDS.map(field => worn[field]).filter(Boolean).map(CommonUtils.initials).join('+');
}

// By name: every Outro move's starts with Outro, and the team's mechanics may not be loaded.
const isOutro = (row: any): boolean => MechanicKey.parse(row.action).name.startsWith('Outro');

/** Quickswaps (swaps not through an Outro) in the opener and the loop. Loop: the Loop Start marker, else after the main DPS's first Outro. */
export function countQuickswaps({ rotation, team }: Pick<CalcInput, 'rotation' | 'team'>): { opener: number; loop: number } {
  const rows = rotation.filter(row => row?.unit && row.action && row.timing !== 'Simultaneous');
  const mainDps = team[0]?.character;
  const marked = rows.findIndex(row => row.loopStartOverride === true);
  const loopStart = marked !== -1 ? marked : rows.findIndex((_, i) => i > 0 && rows[i - 1].unit === mainDps && isOutro(rows[i - 1]));
  const counts = { opener: 0, loop: 0 };
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    if (prev && prev.unit !== row.unit && !isOutro(prev)) counts[loopStart !== -1 && i >= loopStart ? 'loop' : 'opener']++;
  });
  return counts;
}

/** Default allows no quickswaps in the loop and up to 3 in the opener; more is Optimized. */
export function rotationTypeOf({ opener, loop }: ReturnType<typeof countQuickswaps>): SavedRotationType {
  return loop > 0 || opener > 3 ? 'optimized' : 'default';
}

/** The rotation file for a calculator rotation: its inputs, their hash, and optional credit and type. */
export async function buildRotationFile(source: CalcInput, { author, rotationType }: ExportOptions): Promise<RotationFile> {
  const { rotation, team, settings, enemy } = source;
  const hash = await hashRotationInputs(source);
  return { format: 2, hash, rotation, team, settings, enemy, ...(rotationType ? { rotationType } : {}), ...(author ? { author } : {}) };
}

const rounded = (v: number) => Number(v.toFixed(3));

// Rated with the DPS it loses when every reaction is slower.
async function rankedDifficulty(input: CalcInput, { difficulty, dpsStats }: RotationSummary): Promise<RankedDifficulty | undefined> {
  if (!difficulty) return undefined;
  const slower = await Promise.all(DIFFICULTY.reactionScales.map(reactionScale => runSummaryCalculation({ ...input, settings: { ...input.settings, reactionScale } })));
  const reactionLoss = reactionLossOf(dpsStats, slower.map(run => run.dpsStats));
  const { stars, peak } = difficultyStars(difficulty, reactionLoss);
  return { stars: rounded(stars), peak: rounded(peak), reactionLoss: rounded(reactionLoss) };
}

/** A rotation file's ranked results: default builds with the Energy Regen it needs, weapon at R1, default target. */
export async function buildRankedResults(file: RotationFile): Promise<ResultsFile> {
  const { rotation, settings, hash, author, rotationType } = file;
  const enemy = defaultEnemyStats();
  const { team, results } = await runOnDefaultBuilds({ rotation, team: file.team, settings, enemy });
  const difficulty = await rankedDifficulty({ rotation, team, settings, enemy }, results);
  return {
    format: 2,
    hash,
    build: 'default',
    ...(rotationType ? { rotationType } : {}),
    ...(author ? { author } : {}),
    team,
    enemy,
    results: { dpsStats: results.dpsStats, contribution: results.contribution, issues: results.issues, ...(difficulty && { difficulty }) }
  };
}
