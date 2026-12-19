// Default builds carry no Energy Regen: each rotation adds what its units need (runOnDefaultBuilds).
import { runSummaryCalculation } from '../workers/runFullCalculation';
import { calculateEchoStatsForSlot, defaultSubstats, recommendedBuildFor } from '../store/useRosterStore';
import { DSLParser } from '../logic/dsl/dslParser';
import type { TeamSlot } from '../types';
import type { CalcInput, EnergyRequirement, RotationSummary } from '../types/results';
import { CHARACTER_DEFAULTS, MAIN_STAT_VALUES, costsForLayout, defaultRoll } from '../data/db';
import { DataLoader } from './DataLoader';
import { MechanicKey } from './MechanicKey';

const ER = 'ER %';
const CRIT_RATE = 'CR Rate';
const FLAT_STATS = ['ATK', 'HP', 'DEF'];
// More ER substats than this: a 3-cost ER main stat instead, then substats again.
const MAX_ER_SUBSTATS = 3;
const MAX_FLAT_SWAPS = 2;
const MAX_SCALING_SWAPS = 2;
const MAX_CRIT_SWAPS = 4;
const ER_SUBSTAT = Number(defaultRoll(ER));
const ER_MAIN_STAT = MAIN_STAT_VALUES[3][ER];
// Float noise only: any real shortfall leaves the rotation unplayable.
const ER_TOLERANCE = 1e-6;

// ER a build holds: 3-cost main stats and substats.
interface ErStep { mains: number; substats: number }
const erOf = ({ mains, substats }: ErStep) => mains * ER_MAIN_STAT + substats * ER_SUBSTAT;

// `cap`: the ER where the unit's own formulas stop growing. `support`: allies gain from them.
interface ErScaling { cap: number; support: boolean }

const OWN_ER = '@Self.Stat(energyRegen)';
const CAP_SEARCH_MAX = 500;
const ALLY_TARGET = /^@(Team|Active|Next)/;

// Every pointer but the unit's own ER reads as true / 1.
function valueAtEr(formula: string, er: number): number {
  const any: unknown = new Proxy(() => any, { get: (_, key) => (key === Symbol.toPrimitive ? () => 1 : any), apply: () => any });
  const self = new Proxy({}, { get: (_, key) => (key === 'getStat' ? (stat: string) => (stat === 'energyRegen' ? er : 0) : any) });
  return DSLParser.evaluateMath(formula, new Proxy({}, { get: (_, key) => (key === 'self' ? self : any) }));
}

function capOf(formula: string): number | null {
  const top = valueAtEr(formula, CAP_SEARCH_MAX);
  if (top !== valueAtEr(formula, CAP_SEARCH_MAX - 1)) return null;
  let er = CAP_SEARCH_MAX;
  while (er > 0 && valueAtEr(formula, er - 1) === top) er--;
  return er;
}

/** How the unit's own kit scales with its Energy Regen, if it does. Needs its mechanics loaded. */
export function erScalingOf(unit: string): ErScaling | null {
  const formulas = Object.entries(DataLoader.mechanicsDB).filter(([key]) => key.startsWith(MechanicKey.build(unit, ''))).flatMap(([, node]) => [
    ...(node.effects ?? []).map(effect => ({ value: String(effect.value ?? ''), target: effect.target ?? '' })),
    ...(node.hitMults ?? []).map(mult => ({ value: String(mult), target: '' }))
  ]).filter(({ value }) => value.includes(OWN_ER));
  if (formulas.length === 0) return null;
  return {
    cap: Math.max(0, ...formulas.map(({ value }) => capOf(value) ?? 0)),
    support: formulas.some(({ target }) => ALLY_TARGET.test(target))
  };
}

/**
 * ER options, fewest 3-cost mains first, up to every 3-cost on ER: as many substats as a unit gives up
 * (supports 1 + 4, others 3), then a 3-cost main and substats again. With a main, one substat more;
 * on the last main, two for units scaling with ER. `defaultMains`: 3-costs the build has on ER anyway.
 */
function erSteps(cost3Count: number, defaultMains: number, scaling: ErScaling | null): ErStep[] {
  const upTo = (n: number) => Array.from({ length: n + 1 }, (_, i) => i);
  const last = Math.max(defaultMains, cost3Count);
  const substatsWith = (mains: number) => {
    if (scaling?.support) return 1 + MAX_CRIT_SWAPS;
    if (scaling) return mains === last ? MAX_ER_SUBSTATS + 2 : MAX_ER_SUBSTATS;
    return mains > 0 ? MAX_ER_SUBSTATS + 1 : MAX_ER_SUBSTATS;
  };
  return upTo(last).slice(defaultMains).flatMap(mains => upTo(substatsWith(mains)).map(substats => ({ mains, substats })));
}

// `count` ER substats. The first is free; supports then give up Crit. Rate, others flat stats, then the % of their stat.
function withErSubstats(subStats: Record<string, number>, scalingStat: string, count: number, support: boolean): Record<string, number> {
  const next = { ...subStats };
  delete next[ER];
  if (count === 0) return next;
  const flats = FLAT_STATS.flatMap(stat => Array<string>(next[stat] || 0).fill(stat)).slice(0, MAX_FLAT_SWAPS);
  const swaps = support ? Array<string>(Math.min(MAX_CRIT_SWAPS, next[CRIT_RATE] || 0)).fill(CRIT_RATE) : [...flats, ...Array<string>(Math.min(MAX_SCALING_SWAPS, next[scalingStat] || 0)).fill(scalingStat)];
  const used = swaps.slice(0, count - 1);
  used.forEach(stat => { next[stat]--; });
  // First, so a full echo never leaves it out.
  return { [ER]: 1 + used.length, ...next };
}

type RecommendedBuild = NonNullable<ReturnType<typeof recommendedBuildFor>>;

const withEchoes = (slot: TeamSlot, echoes: TeamSlot['echoes']): TeamSlot => {
  const next = { ...slot, echoes };
  return { ...next, echoStats: calculateEchoStatsForSlot(next) };
};

// A build's 3-cost main stats.
const cost3Of = (build: RecommendedBuild): string[] => [build.mainStats?.cost3 ?? []].flat();

// Recommended substats plus a step's ER. Main stats as submitted, but for ER: where the build has it,
// then on the last 3-costs, or the first. `keepMains`: substats only.
function withErStep(slot: TeamSlot, build: RecommendedBuild, step: ErStep, { support = false, onFirst = false, keepMains = false }): TeamSlot {
  const costs = costsForLayout(slot.layout);
  const usual = cost3Of(build);
  const cost3Slots = costs.flatMap((cost, i) => (cost === 3 ? [i] : []));
  const free = cost3Slots.map((_, nth) => nth).filter(nth => usual[nth] !== ER);
  const onEr = new Set([...cost3Slots.map((_, nth) => nth).filter(nth => usual[nth] === ER), ...(onFirst ? free : free.reverse())].slice(0, step.mains));
  const echoes = keepMains ? slot.echoes : slot.echoes.map((echo, i) => {
    const nth = cost3Slots.indexOf(i);
    if (nth === -1) return echo;
    if (onEr.has(nth)) return { ...echo, mainStat: ER };
    return echo.mainStat === ER && usual[nth] ? { ...echo, mainStat: usual[nth] } : echo;
  });
  const scalingStat = slot.echoes[slot.echoes.length - 1]?.mainStat ?? '';
  return withEchoes(slot, defaultSubstats({ ...slot, echoes }, { ...build, subStats: withErSubstats(build.subStats || {}, scalingStat, step.substats, support) }));
}

// What the slot could wear for the ER it needs; more than one is settled by the team's DPS.
// - most units: the first step that holds it
// - supports scaling with ER: each way of reaching their cap (by 3-cost mains)
// - units scaling only themselves: every step from there to their cap, with the ER main on either 3-cost;
//   ER past what they need stays only if it raises the DPS
// `keepMains`: main stats stay as they are.
function erOptions(slot: TeamSlot, requirement: EnergyRequirement | undefined, keepMains = false): TeamSlot[] {
  const build = slot.character ? recommendedBuildFor(slot.character, slot.mode) : undefined;
  if (!build) return [slot];
  const scaling = erScalingOf(slot.character);
  const cost3Count = costsForLayout(slot.layout).filter(cost => cost === 3).length;
  const defaultMains = keepMains
    ? slot.echoes.filter(echo => echo.mainStat === ER).length
    : cost3Of(build).slice(0, cost3Count).filter(stat => stat === ER).length;
  const steps = erSteps(keepMains ? defaultMains : cost3Count, defaultMains, scaling);
  const wear = (step: ErStep, onFirst = false) => withErStep(slot, build, step, { support: !!scaling?.support, onFirst, keepMains });

  // ER the echoes must add to the rest of the gear (and, for the cap, to always-on buffs).
  const worn = slot.echoStats.energyRegen || 0;
  const needed = requirement?.required ? requirement.required - (requirement.current - worn) : 0;
  const toCap = scaling?.cap ? scaling.cap - ((requirement?.buffed ?? CHARACTER_DEFAULTS.energyRegen) - worn) : 0;
  const holds = (er: number) => (step: ErStep) => erOf(step) >= er - ER_TOLERANCE;
  const last = steps.length - 1;
  const indexFor = (er: number) => { const at = steps.findIndex(holds(er)); return at === -1 ? last : at; };

  if (scaling?.support) {
    const byMains = [...new Set(steps.map(step => step.mains))].flatMap(mains => steps.find(step => step.mains === mains && holds(Math.max(needed, toCap))(step)) ?? []);
    return (byMains.length > 0 ? byMains : [steps[last]]).map(step => wear(step));
  }
  const from = indexFor(needed);
  return steps.slice(from, Math.max(from, scaling ? indexFor(toCap) : from) + 1)
    .flatMap(step => [wear(step), ...(scaling && step.mains > defaultMains ? [wear(step, true)] : [])]);
}

interface BuildRun { team: TeamSlot[]; results: RotationSummary }

const twoMinDps = ({ results }: BuildRun) => results.dpsStats.twoMinDps ?? 0;
const sameEchoes = (a: TeamSlot, b: TeamSlot) => JSON.stringify(a.echoes) === JSON.stringify(b.echoes);

// Each slot on its first option, then on whichever of the others raises the team's DPS.
async function settleOptions(start: BuildRun, options: TeamSlot[][], calculate: (team: TeamSlot[]) => Promise<BuildRun>): Promise<BuildRun> {
  let best = options.every(([first], i) => sameEchoes(first, start.team[i])) ? start : await calculate(options.map(([first]) => first));
  for (const [i, [, ...others]] of options.entries()) {
    const tried = await Promise.all(others.map(option => calculate(best.team.map((slot, at) => (at === i ? option : slot)))));
    best = tried.reduce((top, next) => (twoMinDps(next) > twoMinDps(top) ? next : top), best);
  }
  return best;
}

/**
 * Runs a rotation on default builds: recommended substats and R1, everything else as submitted, and
 * the Energy Regen each unit needs here (up to every 3-cost on ER). Supports whose ER scales the team's
 * buffs reach their cap; units scaling only themselves go towards theirs only while it raises the
 * team's 2-minute DPS.
 */
export async function runOnDefaultBuilds({ team, ...run }: CalcInput): Promise<BuildRun> {
  await DataLoader.loadTeamMechanics(team);
  const calculate = async (next: TeamSlot[]) => ({ team: next, results: await runSummaryCalculation({ ...run, team: next }, undefined, true) });
  const plain = await calculate(team.map(slot => {
    if (!slot.character) return slot;
    const build = recommendedBuildFor(slot.character, slot.mode);
    return withEchoes({ ...slot, rank: CHARACTER_DEFAULTS.rank }, build ? defaultSubstats(slot, build) : slot.echoes);
  }));
  return settleOptions(plain, plain.team.map(slot => erOptions(slot, plain.results.energyRequirements?.[slot.character])), calculate);
}

/**
 * Runs a changed ranked team (other weapon, sequence or echoes), refitting the Energy Regen of units
 * whose build no longer holds the right amount. `keepMains`: slots whose main stats were picked.
 */
export async function runWithRefittedEnergy({ team, ...run }: CalcInput, keepMains: boolean[], isCancelled?: () => boolean, urgent = false): Promise<BuildRun> {
  await DataLoader.loadTeamMechanics(team);
  const calculate = async (next: TeamSlot[]) => ({ team: next, results: await runSummaryCalculation({ ...run, team: next }, isCancelled, false, urgent) });
  const start = await calculate(team);
  const options = team.map((slot, i) => {
    const fits = erOptions(slot, start.results.energyRequirements?.[slot.character], keepMains[i]);
    if (!fits.some(option => sameEchoes(option, slot))) return fits;
    // Enough already; a unit scaling only itself may still gain from another amount.
    return erScalingOf(slot.character)?.support === false ? [slot, ...fits.filter(option => !sameEchoes(option, slot))] : [slot];
  });
  return settleOptions(start, options, calculate);
}
