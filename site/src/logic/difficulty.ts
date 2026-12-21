// Difficulty of a 2-minute run: how each press is made, then points per second over real time.
import { DataLoader } from '../utils/DataLoader';
import { GAME_DEFAULTS } from '../data/db';
import { DIFFICULTY, DIFFICULTY_CURVE, DIFFICULTY_REFERENCE, MAX_STARS, PRESS_STYLES } from '../data/difficulty';
import type { PressStyle } from '../data/difficulty';
import { framesToSeconds, toFrames } from '../utils/Frames';
import type { DifficultyRun, DifficultyScore, DpsStats } from '../types/results';
import { bindingKey } from './inputBindings';
import { isOneOfMoves } from './castRows';
import { DSLParser } from './dsl/dslParser';
import { resourceCap } from './resources';
import { TWO_MIN } from './rotationRows';

interface Press {
  // Real seconds: cutscenes count, as a breather.
  t: number;
  style: PressStyle;
  unit: string;
  action: string | null;
}

const SWAP_STYLES: ReadonlySet<PressStyle> = new Set(['defaultSwap', 'swap', 'swapCancel', 'comboSwap', 'tightComboSwap']);
const INTRO_STYLES: ReadonlySet<PressStyle> = new Set(['intro', 'tightIntro']);

const isCast = (row: any, type: string): boolean => !!row?.castTypes?.includes(type);

// `action` only comes out right after `last`: a combo to swap back for.
function continuesCombo(action: string, last: string): boolean {
  const move = DataLoader.mechanicsDB[action];
  return !move?.isSwapInDefault && isOneOfMoves(last, DSLParser.comboRefs(move?.triggerRule ?? '').map(DSLParser.refKey));
}

// Least time left on a teammate's planned buff on `row`'s unit.
function leastBuffLeft(row: any): number {
  const [shortest, longest] = DIFFICULTY.buffRange;
  const left = Object.values(row.activeBuffs || {})
    .filter((buff: any) => buff.maxDuration >= shortest && buff.maxDuration < longest && buff.provider !== row.unit && buff.provider !== 'System' && buff.target === row.unit && buff.duration > 0)
    .map((buff: any) => Number(buff.duration));
  return Math.min(Infinity, ...left);
}

const CANCELS = {
  prio: { instant: 'instant', partial: 'partial', full: 'cancel' },
  dodge: { instant: 'instantDodge', partial: 'partialDodge', full: 'dodge' },
  jump: { instant: 'instantJump', partial: 'partialJump', full: 'jump' }
} as const satisfies Record<string, Record<string, PressStyle>>;

// Real seconds and the game time there, in order; straight lines between.
type Clock = Array<{ real: number; game: number }>;

function gameTimeAt(clock: Clock, real: number): number {
  const next = clock.findIndex(point => point.real > real);
  if (next === 0 || clock.length === 0) return clock[0]?.game ?? real;
  if (next === -1) return clock[clock.length - 1].game + real - clock[clock.length - 1].real;
  const [a, b] = [clock[next - 1], clock[next]];
  return a.game + ((real - a.real) / (b.real - a.real)) * (b.game - a.game);
}

/** Every press of a run's first 2 minutes, how long they take in real seconds, and the game clock over them. */
function pressesOf(rows: any[]): { presses: Press[]; seconds: number; field: DifficultyRun['field']; clock: Clock } {
  const presses: Press[] = [];
  const clock: Clock = [];
  // Skips points overlapping moves already passed.
  const addToClock = (real: number, game: number) => {
    const last = clock[clock.length - 1];
    if (!last || (real > last.real && game >= last.game)) clock.push({ real, game });
  };
  const field: DifficultyRun['field'] = [];
  // Per unit: last row, real time it left the field, moves since its Concerto filled.
  const lastRow: Record<string, any> = {};
  const leftAt: Record<string, number> = {};
  const movesSinceFull: Record<string, number> = {};
  let seconds = framesToSeconds(TWO_MIN);
  let prev: any = null;
  let pressedAt = -Infinity;
  let tightOutro = false;
  // The last row is a default swap-in move: it came out without a press of its own.
  let cameOutAlone = false;

  for (const row of rows) {
    if (!row?.unit || !row.action) continue;
    if (row.gameTimeStart >= TWO_MIN) break;
    const { unit, action } = row;
    const t = framesToSeconds(row.timeStart);
    seconds = t + framesToSeconds(row.duration || 0);
    if (row.timing === 'Simultaneous') {
      presses.push({ t, style: 'parallel', unit, action });
      continue;
    }
    const game = framesToSeconds(row.gameTimeStart);
    addToClock(t, game);
    const frozen = (row.duration || 0) - (row.gameTimePassed ?? row.duration ?? 0);
    if (frozen > 0) {
      const freezeAt = framesToSeconds(row.freezeStart || 0);
      addToClock(t + freezeAt, game + freezeAt);
      addToClock(t + freezeAt + framesToSeconds(toFrames(frozen)), game + freezeAt);
    }
    if (prev?.unit !== unit) field.push({ t: game, unit });
    if (prev && prev.unit !== unit) leftAt[prev.unit] = t;
    // The swap itself: pressed as the Intro.
    if (isCast(row, 'Outro')) {
      tightOutro = (movesSinceFull[unit] ?? Infinity) <= 1 || leastBuffLeft(row) < DIFFICULTY.tightBuff;
      movesSinceFull[unit] = 0;
      prev = row;
      continue;
    }

    const move = DataLoader.mechanicsDB[action];
    const isFull = (row.concerto?.[unit] ?? 0) >= resourceCap(unit, 'concerto') - 0.5;
    movesSinceFull[unit] = movesSinceFull[unit] > 0 ? movesSinceFull[unit] + 1 : isFull ? 1 : 0;
    const swapInAlone = cameOutAlone;
    cameOutAlone = false;
    let style: PressStyle;
    let onCooldown = false;

    if (isCast(row, 'Intro')) {
      style = tightOutro ? 'tightIntro' : 'intro';
    } else if (!prev) {
      style = 'spam';
    } else if (prev.unit !== unit && !isCast(prev, 'Outro')) {
      const own = lastRow[unit];
      const comboLeft = own ? (own.unitCombos?.[unit]?.expiration ?? -1) - row.gameTimeStart : -1;
      cameOutAlone = !!move?.isSwapInDefault;
      if (comboLeft >= 0 && continuesCombo(action, own.action)) style = comboLeft < DIFFICULTY.tightComboFrames ? 'tightComboSwap' : 'comboSwap';
      else if ((row.timing === 'Instant_Cancel' && !cameOutAlone) || own?.timing?.startsWith('SwapCancel')) style = 'swapCancel';
      else style = cameOutAlone ? 'defaultSwap' : 'swap';
      onCooldown = t - (leftAt[unit] ?? -Infinity) < GAME_DEFAULTS.swapCooldown + DIFFICULTY.onCooldown && t - pressedAt < DIFFICULTY.cooldownBuffer;
    } else {
      const cancels = CANCELS[isCast(row, 'Dodge') ? 'dodge' : isCast(row, 'Jump') ? 'jump' : 'prio'];
      const hits = DataLoader.mechanicsDB[prev.action]?.hitMults?.length ?? 0;
      if (prev.timing === 'Instant_Cancel' && swapInAlone) style = 'instantSwapIn';
      else if (row.inputType === 'Release') style = 'release';
      // The follow-up that cuts a jump on frame 0.
      else if (prev.timing === 'JCC') style = 'jcc';
      else if (row._reactGate) style = 'gate';
      // Waited out with nothing else on the button.
      else if (row.waitTime > GAME_DEFAULTS.reactionTime && cancels === CANCELS.prio) style = 'mash';
      else if (prev.timing === 'Instant_Cancel') style = cancels.instant;
      else if (prev._reactNext) style = (prev.allowedHits ?? Infinity) < hits ? cancels.partial : cancels.full;
      else style = bindingKey(row) === bindingKey(prev) ? 'spam' : 'mash';
    }

    presses.push({ t, style, unit, action });
    if (onCooldown) presses.push({ t, style: 'cooldownSwap', unit, action: null });
    pressedAt = t;
    lastRow[unit] = row;
    prev = row;
  }
  return { presses, seconds, field, clock };
}

// Points per press, with the bonus for fast ones.
function pointsOf(presses: Press[]): number[] {
  let pressedAt = -Infinity;
  let swappedAt = -Infinity;
  return presses.map(({ t, style }) => {
    const { points } = PRESS_STYLES[style];
    if (style === 'cooldownSwap') return points;
    const isSwap = SWAP_STYLES.has(style);
    const gap = t - (isSwap ? swappedAt : pressedAt);
    const isRushed = style !== 'spam' && gap > 0 && gap < (isSwap ? DIFFICULTY.rushStay : DIFFICULTY.rushGap);
    pressedAt = t;
    if (isSwap || INTRO_STYLES.has(style)) swappedAt = t;
    return isRushed ? points * DIFFICULTY.rushMult : points;
  });
}

// Points per second in each window, by window start.
function lineOf(presses: Press[], points: number[], seconds: number): number[] {
  const { step, window } = DIFFICULTY;
  const binCount = Math.floor(seconds / step) + 1;
  const width = window / step;
  const sums = new Array<number>(binCount + 1).fill(0);
  presses.forEach(({ t }, i) => { sums[Math.min(binCount - 1, Math.floor(t / step)) + 1] += points[i]; });
  for (let i = 1; i <= binCount; i++) sums[i] += sums[i - 1];
  return Array.from({ length: Math.max(1, binCount - width) }, (_, i) => (sums[Math.min(binCount, i + width)] - sums[i]) / window);
}

const mean = (values: number[]): number => values.reduce((sum, v) => sum + v, 0) / (values.length || 1);

function averageOf(line: number[]): number {
  const weights = line.map((_, i) => DIFFICULTY.startWeight + (1 - DIFFICULTY.startWeight) * Math.min(1, (i * DIFFICULTY.step) / DIFFICULTY.warmUp));
  return line.reduce((sum, v, i) => sum + v * weights[i], 0) / weights.reduce((sum, w) => sum + w, 0);
}

const peakLength = (line: number[]): number => Math.max(1, Math.floor(line.length * DIFFICULTY.peakShare));

// Around the line's tallest point: the window it covers, and on while the line stays near that height. Real seconds.
function peakZoneOf(line: number[]): { start: number; end: number } {
  const top = line.indexOf(Math.max(...line));
  const isHigh = (i: number) => line[i] >= line[top] * DIFFICULTY.peakZoneDepth;
  let start = top;
  let end = top;
  while (start > 0 && isHigh(start - 1)) start--;
  while (end < line.length - 1 && isHigh(end + 1)) end++;
  const { step, window } = DIFFICULTY;
  const center = (i: number) => i * step + window / 2;
  return { start: Math.min(center(start), top * step), end: Math.max(center(end), top * step + window) };
}

// The line over game time. Windows centered in one cutscene share a moment: the hardest counts.
function gameLineOf(line: number[], clock: Clock): DifficultyRun['line'] {
  const out: DifficultyRun['line'] = [];
  line.forEach((v, i) => {
    const real = i * DIFFICULTY.step + DIFFICULTY.window / 2;
    const point = { t: gameTimeAt(clock, real), real, score: stretchScore(v) };
    const last = out[out.length - 1];
    if (!last || point.t > last.t) out.push(point);
    else if (point.score > last.score) out[out.length - 1] = { ...point, t: last.t };
  });
  return out;
}

// Distinct 3-move strings: how much there is to memorize.
function stringCount(presses: Press[]): number {
  const moves = presses.flatMap(p => (p.action ? [p.action] : []));
  return new Set(moves.slice(2).map((move, i) => `${moves[i]}|${moves[i + 1]}|${move}`)).size;
}

// A stretch's points per second, on the rating's scale: a middling peak reads like a middling rating.
const stretchScore = (pointsPerSecond: number): number => (pointsPerSecond / DIFFICULTY_REFERENCE.peak) * DIFFICULTY_REFERENCE.medianScore;

/** Difficulty of a 2-minute run, before the DPS lost to slower reactions (difficultyStars). */
export function rateRun(rows: any[]): DifficultyRun {
  const { presses, seconds, field, clock } = pressesOf(rows);
  const line = lineOf(presses, pointsOf(presses), seconds);
  const peak = mean([...line].sort((a, b) => b - a).slice(0, peakLength(line)));
  const { average, peak: middlingPeak, strings } = DIFFICULTY_REFERENCE;
  const zone = peakZoneOf(line);
  const pace = (1 - DIFFICULTY.peakWeight) * (averageOf(line) / average) + DIFFICULTY.peakWeight * (peak / middlingPeak);
  return {
    score: pace * (stringCount(presses) / strings) ** DIFFICULTY.variety,
    peakScore: stretchScore(peak),
    seconds: Math.min(gameTimeAt(clock, seconds), framesToSeconds(TWO_MIN)),
    line: gameLineOf(line, clock),
    peakZone: { start: gameTimeAt(clock, zone.start), end: gameTimeAt(clock, zone.end) },
    field,
    presses: presses.map(({ t, style }) => ({ real: t, style }))
  };
}

// Monotone cubic (Fritsch-Carlson) slopes through DIFFICULTY_CURVE.
const CURVE_SLOPES: number[] = (() => {
  const steps = DIFFICULTY_CURVE.slice(1).map(([x], i) => x - DIFFICULTY_CURVE[i][0]);
  const rises = DIFFICULTY_CURVE.slice(1).map(([, y], i) => (y - DIFFICULTY_CURVE[i][1]) / steps[i]);
  const endSlope = (h0: number, h1: number, d0: number, d1: number) => Math.min(3 * d0, Math.max(0, ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1)));
  const inner = rises.slice(1).map((rise, i) => (3 * (steps[i] + steps[i + 1])) / ((2 * steps[i + 1] + steps[i]) / rises[i] + (steps[i + 1] + 2 * steps[i]) / rise));
  const last = rises.length - 1;
  return [endSlope(steps[0], steps[1], rises[0], rises[1]), ...inner, endSlope(steps[last], steps[last - 1], rises[last], rises[last - 1])];
})();

/** A difficulty score in stars, 0 up to (never reaching) MAX_STARS. */
export function starsOf(score: number): number {
  const x = Math.max(0, score / DIFFICULTY_REFERENCE.hardestScore);
  const last = DIFFICULTY_CURVE.length - 1;
  const [endX, endY] = DIFFICULTY_CURVE[last];
  if (x >= endX) return MAX_STARS - (MAX_STARS - endY) * Math.exp((-(x - endX) * Math.max(CURVE_SLOPES[last], 0.05)) / (MAX_STARS - endY));
  const i = DIFFICULTY_CURVE.findIndex(([, ], k) => x < DIFFICULTY_CURVE[k + 1][0]);
  const [[x0, y0], [x1, y1]] = [DIFFICULTY_CURVE[i], DIFFICULTY_CURVE[i + 1]];
  const h = x1 - x0;
  const t = (x - x0) / h;
  return y0 * (1 + 2 * t) * (1 - t) ** 2 + h * CURVE_SLOPES[i] * t * (1 - t) ** 2 + y1 * t * t * (3 - 2 * t) + h * CURVE_SLOPES[i + 1] * t * t * (t - 1);
}

/** A rating in stars. `reactionLoss`: share of the 2-minute DPS lost with slower reactions. */
export const difficultyStars = ({ score, peakScore }: DifficultyScore, reactionLoss = 0): { stars: number; peak: number } => ({
  stars: starsOf(score * (1 + DIFFICULTY.reactionWeight * reactionLoss)),
  peak: starsOf(peakScore)
});

/** Share of the 2-minute DPS lost, averaged over runs with slower reactions. */
export const reactionLossOf = (normal: DpsStats, slower: DpsStats[]): number =>
  (normal.twoMinDps > 0 ? Math.max(0, 1 - mean(slower.map(stats => stats.twoMinDps)) / normal.twoMinDps) : 0);
