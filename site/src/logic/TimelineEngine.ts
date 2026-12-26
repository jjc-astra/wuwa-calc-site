import { DataLoader } from '../utils/DataLoader';
import { getMechanicOwners } from './MechanicOwners';
import {
  RESOURCE_KEYS, WAITABLE_RESOURCE_KEYS, addResource, readResource, readRequested, resourceCap, isEnemyResource,
  energyRegenMult, energyRegenPct, resourceLabel, resourceRequirement, capHitIndex, buildupRateMult
} from './resources';
import { beforeKey, deltaKey, forteKey, holdSlotNumber, lateDeltaKey, requestedDeltaKey } from '../utils/ResourceKeys';
import { backfillPools, cloneJson, dropdownSnapshot, hitState, inheritPools, plainCopy, ROW_LINK_KEYS } from './rowState';
import { toRunInput, parseTiming, timingLabel, splitLoopSegments, loopTiming, isMainDpsOutro } from './rotationRows';
import { asDslResult, castModifiers as castModifiersOf, castRule, scopedKey, eventModifier, isBuffEffect, isDslExpr, isPlaceholderProvider, modifierSet, moveRefs, readsSelfStats, rowStartEvents, ruleCooldownWait, ruleEventsMatch, sortedPrioritySteps, stacksAfterSpending, type RuleEvent } from './engineValues';
import { MechanicKey, SYSTEM_NAMESPACE } from '../utils/MechanicKey';
import { CommonUtils } from '../utils/Common';
import { teamCharacters } from '../utils/TeamUtils';
import { DSLParser, NAMESPACE_REF } from './dsl/dslParser';
import { ContextManager } from './ContextManager';
import { isCastAlongside, isSwapIn, isSwapOut, nextCastRow, prevCastRow } from './castRows';
import { markBuffsChanged } from './CombatCalculator';
import { EventManager, ALWAYS_SOURCE, ALWAYS_CHECK } from './EventManager';
import { calculateEchoStatsForSlot } from '../store/useRosterStore';
import { CHARACTER_DEFAULTS, DEFAULT_SWAP_TIMING, ENEMY_DEFAULTS, GAME_DEFAULTS, MECHANICS_NOTATION, SIM_CONSTANTS } from '../data/db';
import type { Effect, MechanicNode, HoldConfig, MoveOrigin, EnemyStats, InputBinding, RunOptions } from '../types';
import { bindingKey, bindingsOf, continuesHold, isMashable, resolveRowBinding } from './inputBindings';
import { returningStance, sortedStanceChanges, type TimedStance } from '../utils/Stance';
import { type Frames, toFrames, roundFrames, secondsToFrames, framesToSeconds, formatFramesAsSeconds, frozenFramesWithin, hitFrameOffsets } from '../utils/Frames';

const hitsText = (n: number): string => `${n} hit${n === 1 ? '' : 's'}`;

export interface QueuedHit {
  originRow: any;
  originActionId: string;
  originMoveData: MechanicNode;
  hitIndex: number;
  totalHits: number;
  hitMult: number | string;
  origin: MoveOrigin;
  hitModifiers: Set<string>;
  executeAt: Frames;
  // When its move was cast (or triggered).
  castAt: Frames;
  isProc: boolean;
}

// Run mode:
// - full: everything (table, Results, Ending Rotation preview)
// - lean: timings, resources, messages only (loop analysis)
export type EngineMode = 'full' | 'lean';

// Max nested event depth before the chain is cut as a loop.
const MAX_EVENT_DEPTH = 32;
// Context for math that only reads @Default.
const DEFAULTS_ONLY_CTX = { default: GAME_DEFAULTS };
const defaultsOnlyCache = new Map<string, boolean>();
// True when the math reads only @Default values.
function readsOnlyDefaults(mathStr: string): boolean {
  let result = defaultsOnlyCache.get(mathStr);
  if (result === undefined) {
    const js = DSLParser._translatePointers(mathStr);
    result = /\bctx\b/.test(js) && !/\bctx\b(?!\.default\.)/.test(js);
    defaultsOnlyCache.set(mathStr, result);
  }
  return result;
}

// A gated next input (cooldown, resource) whose binding casts another move until the gate opens.
interface GateWatch {
  row: any;
  move: MechanicNode;
  // The row the gate is watched from, and its move.
  fromRow: any;
  fromMove: MechanicNode;
  cdReadyAt: number;
  resourceBlocked: boolean;
  resourceAt?: number;
  altPriority: number;
  altBinding: string;
  label: string;
}

const RUN_PROFILES: Record<EngineMode, { dropdownSnapshots: boolean; hitLog: boolean }> = {
  full: { dropdownSnapshots: true,  hitLog: true },
  lean: { dropdownSnapshots: false, hitLog: false }
};

// Engine-internal hold-cursor trackers.
const HOLD_BOOKKEEPING_TRACKERS = new Set(['Hold_Start', 'Hold_Unit', 'Hold_Input', 'Cursor_Pos', 'Cursor_Accumulated', 'Forte_Win_Center', 'Forte_Win_Size']);

/** True for authored trackers shown on the Timeline (not engine bookkeeping). */
export const isTimelineTracker = (name: string): boolean =>
  !name.startsWith('__sys_') && !name.endsWith('_Delta') && !HOLD_BOOKKEEPING_TRACKERS.has(name);

/** Timeline identity of a buff bar. */
export const timelineBuffInfo = (buff: Effect) => ({
  name: buff.name || '',
  provider: buff.provider,
  target: buff.target,
  appliesTo: buff.appliesTo,
  stat: buff.stat,
  value: buff.value,
  label: buff.label,
  maxStacks: Number(buff.maxStacks) || 1,
  permanent: (buff.maxDuration ?? 0) >= GAME_DEFAULTS.permanentDuration,
  source: buff.source,
  sourceOwner: buff.sourceOwner
});

/** Timeline info for a cooldown: owner, System flag, charges. */
export const timelineCooldownInfo = (key: string, unit: string, name: string) => ({
  key, unit, name,
  isSystem: unit === SYSTEM_NAMESPACE || !!DataLoader.mechanicsDB[MechanicKey.build(SYSTEM_NAMESPACE, name)],
  maxCharges: Number(DataLoader.mechanicsDB[key]?.maxCharges) || 1
});

// Number of hits that land: cast cut-off, or a proc's allowedHits.
const hitLimit = (hit: QueuedHit): number =>
  hit.isProc ? hit.originMoveData.allowedHits ?? Infinity : hit.originRow.allowedHits;

const isNextTarget = (target: unknown): boolean => target === '@Next' || target === 'Next';

// A cancel window the next cast can use. `time`: its frame; `at`: when the row ends, after the reaction time.
interface OpenWindow { index: number; time: Frames; at: Frames; hits: number; reaction: Frames; jcc: boolean }

const isSwapTiming = (timing: unknown): boolean => ['Swap', 'SwapCancel'].includes(parseTiming(timing).kind);

// Longest a row waits on queued hits to become castable (_computeCastWait).
const WAIT_HORIZON = secondsToFrames(3);

// Simulates a rotation row by row: timings, resources, buffs, events, hit queue.
const COOLDOWN_WARNING_TAIL = '(on cooldown).';
/** A cooldown wait warning: the move is just late, not impossible. */
export const isCooldownWarning = (msg: string): boolean => msg.endsWith(COOLDOWN_WARNING_TAIL);

// A condition in words: "@Self.Follows(@Hiyuki(Present Self 1))" -> "Present Self 1 before it"; drops "@Self.".
const plainRule = (text: string): string => text
  .replace(NAMESPACE_REF, (_, _ns, name) => name.trim())
  .replace(/@Self\.Follows\(((?:[^()]|\([^()]*\))*)\)/gi, '$1 before it')
  .replace(/@Self\.PrevAction\s*==\s*([^|&)]+)/gi, '$1 before it')
  .replace(/@Self\.|@Move\./g, '').replace(/\s*\|\|\s*/g, ' or ').replace(/\s*&&\s*/g, ' and ').trim();

// Tune Break Ready missing: its own warning, not a combo one.
const TUNE_PROMPT_MISSING = 'Tune Break prompt not available';

// A condition that's only a check on the last action.
const COMBO_CHECK = /^@Self\.(?:PrevAction\s*==[^|&]+|Follows\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))$/i;

// A false part of a cast rule as what's missing: "needs X", "blocked by X", "needs A or B first, not C".
function missingPart(part: string, prev: string): string {
  const anyOf = /^ANY\(/i.test(part) ? DSLParser._splitArgs(part.slice(4, -1)) : [part];
  // Tracker counts are internal: named only when nothing else would do.
  const shown = anyOf.filter(option => !/@Self\.Tracker\(/i.test(option));
  const options = shown.length > 0 ? shown : anyOf;
  const combos = options.map(option => /^@Move\.IsSwapIn$/i.test(option) ? ['a swap-in']
    : COMBO_CHECK.test(option) ? DSLParser.comboRefs(option).map(plainRule) : []);
  if (combos.every(names => names.length > 0)) {
    const names = combos.flat();
    return `needs ${names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]} first, not ${prev}`;
  }
  if (/^!@Move\.IsSwapOut$/i.test(part)) return "can't be swapped out of";
  const buff = part.match(/^(!?)@Self\.HasBuff\((.+)\)$/i);
  if (buff && !buff[1] && plainRule(buff[2]) === 'Tune Break Ready') return TUNE_PROMPT_MISSING;
  if (buff) return `${buff[1] ? 'blocked by' : 'needs'} ${plainRule(buff[2])}`;
  if (/^@Move\.IsNextInCombo$/i.test(part)) return 'not next in combo';
  if (/^!?@Self\.IsMidair$/i.test(part)) return `needs to be ${part.startsWith('!') ? 'on the ground' : 'in mid-air'}`;
  return `needs ${options.map(plainRule).join(' or ')}`;
}

export class TimelineEngineClass {
  damageQueue: QueuedHit[] = [];
  currentGlobalGameTime = 0;
  currentGlobalRealTime = 0;
  // The last game freeze, in real time.
  _lastFreeze = { start: 0, frames: 0 };
  isRecalculating = false;
  lastSwapOutTime: Record<string, number> = {};
  _localBuffCache: Record<string, Effect> = {};
  _globalBuffCache: Record<string, Effect | null> = {};
  _enemyConfig: EnemyStats = ENEMY_DEFAULTS;
  _run = RUN_PROFILES.full;
  // GAME_DEFAULTS.reactionTime, or 0 with the run's reactionTime option off.
  _reactionFrames: Frames = toFrames(0);
  // GAME_DEFAULTS.gateReactionTime, or 0 with it off.
  _gateReactionFrames: Frames = toFrames(0);
  // The next input's gate while that input would cast something else (see _watchGate).
  _gate: GateWatch | null = null;
  // Reaction time in the previous row's duration, shown on the next non-Simultaneous row.
  _cutReaction: { frames: Frames; label: string } | null = null;
  // Per-run cache of _getModifiedMoveData by actionId.
  _moveDataCache = new Map<string, MechanicNode | null>();
  // Nested events currently firing, outermost first.
  _eventChain: string[] = [];
  // Timeline change log state (_logTimeline).
  _buffWatch = new Map<string, { sig: string; stacks: number }>();
  _trackerWatch = new Map<string, number>();
  _refreshedBuffs = new Set<string>();
  _buffRanOutAt = new Map<string, number>();
  // While _computeCastWait's dry run lands hits: skips what it can't undo (other rows' bookkeeping, the Timeline log).
  _dryRun = false;
  // Compiled hitConditions per mechanic.
  _hitConditions = new WeakMap<MechanicNode, { _compiledRule?: any }>();
  // Last logged cooldown timers and their owners.
  _cooldownWatch = new Map<string, { remaining: number; until: number; at: number; charges?: number }>();
  _cooldownOwners = new Map<string, { unit: string; name: string }>();
  // Per row: Generated adjustments from hits credited to or away from it, and whether its window closed.
  _preCastOnField: string | undefined;
  _deltaCredits = new WeakMap<object, { adj: Record<string, number>; done: boolean }>();
  // Each resource measured per move: what it actually changed (pool) and what it tried to (uncapped).
  _deltaMeasures = RESOURCE_KEYS.flatMap(key => [
    { read: (state: any, unit: string) => readResource(state, key, unit), delta: deltaKey(key), late: lateDeltaKey(key) },
    { read: (state: any, unit: string) => readRequested(state, key, unit), delta: requestedDeltaKey(key), late: undefined as string | undefined }
  ]);

  recalculateState(
    activeRows: any[],
    team: any[] = [],
    options: RunOptions & { mode?: EngineMode } = {},
    enemyConfig: EnemyStats = ENEMY_DEFAULTS
  ): any[] {
    if (activeRows.length === 0) return [];

    this.isRecalculating = true;
    this._run = RUN_PROFILES[options.mode ?? 'full'];
    const reactionScale = options.reactionTime === false ? 0 : options.reactionScale ?? 1;
    this._reactionFrames = toFrames(GAME_DEFAULTS.reactionTime * reactionScale);
    this._gateReactionFrames = toFrames(GAME_DEFAULTS.gateReactionTime * reactionScale);
    this._gate = null;
    this._cutReaction = null;
    this._moveDataCache = new Map();
    this._enemyConfig = enemyConfig;
    this.damageQueue = [];
    this.currentGlobalGameTime = 0;
    this.currentGlobalRealTime = 0;
    this._lastFreeze = { start: 0, frames: 0 };
    this.lastSwapOutTime = {};
    this._localBuffCache = {};
    this._eventChain = [];
    this._buffWatch = new Map();
    this._trackerWatch = new Map();
    this._refreshedBuffs = new Set();
    this._buffRanOutAt = new Map();
    this._cooldownWatch = new Map();
    this._cooldownOwners = new Map();
    this._deltaCredits = new WeakMap();

    team.forEach(slot => {
      if (slot?.character) slot.echoStats = calculateEchoStatsForSlot(slot);
    });

    const activeTeam = this._setupEventBoard(team);
    let accumulatedTime = 0;
    let accumulatedGameTime = 0;
    const unitBusyUntil: Record<string, number> = {};
    // Latest row per unit (for motion stop pauses).
    const lastRowByUnit: Record<string, any> = {};
    // Longest-running off-field animation per unit, with its end in real frames.
    const animationByUnit: Record<string, { row: any; end: number }> = {};
    // Swap-back lockout per unit. Combat starts on slot 1.
    const swapBackReadyAt: Record<string, number> = {};

    // @Prev, @Next, @Self.PrevAction
    activeRows.forEach((row, i) => {
      row.arrayIndex = i;
      row.prevRow = i > 0 ? activeRows[i - 1] : null;
      row.nextRow = i < activeRows.length - 1 ? activeRows[i + 1] : null;
    });
    // @Self.NextAction: the unit's own next action, not necessarily the next row.
    const upcomingActions: Record<string, string> = {};
    for (let i = activeRows.length - 1; i >= 0; i--) {
      const row = activeRows[i];
      row.nextUnitActions = { ...upcomingActions };
      if (row.unit && row.action) upcomingActions[row.unit] = row.action;
    }

    for (let i = 0; i < activeRows.length; i++) {
      const currentData = activeRows[i];
      currentData.dropdownState = null;
      currentData.energyLog = [];
      currentData.timelineEvents = [];
      currentData.enemyLevel = enemyConfig.level;
      currentData.enemyRes = enemyConfig.res;
      const prevData = i > 0 ? activeRows[i - 1] : this._startData(activeRows, team);
      // Until this row casts, the previous unit is still on field.
      this._preCastOnField = prevData.unit || undefined;

      if (!currentData.unit) {
        this._applyInheritance(currentData, prevData, accumulatedTime, accumulatedGameTime, team);
        currentData.timeStart = accumulatedTime;
        currentData.gameTimeStart = accumulatedGameTime;
        if (this._run.dropdownSnapshots) currentData.dropdownState = plainCopy(currentData, ROW_LINK_KEYS);
        continue;
      }

      currentData.damageInstances = [];
      currentData._pendingHits = [];
      // Clear stale errors from the last run.
      currentData._holdUnreachable = undefined;
      currentData._gaugesSettled = undefined;
      currentData.motionStopPauses = undefined;
      currentData.backOnFieldAt = undefined;
      currentData._reactGate = undefined;

      // Set by the release lookahead; reused by cursor tracking below.
      let holdConfigCache: { config: HoldConfig; mode: string; speed: number; maxVal: number; center: number; size: number } | null = null;
      const holdWaitReasons: Array<{ label: string; valueFrames: Frames }> = [];

      const dbMove =
        this._getModifiedMoveData(currentData.action) ||
        ({ name: currentData.action } as MechanicNode);

      currentData.moveName = dbMove.name || currentData.action;
      // Simultaneous-only moves (some echoes) always cast in parallel.
      if (dbMove.simultaneous) currentData.timing = 'Simultaneous';
      currentData.castTypes = dbMove.castTypes || (currentData.action ? [currentData.action] : []);
      currentData.dmgTypes = dbMove.dmgTypes || [];
      // Normal Outros spend Concerto; Unison Outros don't (loop detection).
      currentData.spendsConcerto = Number(dbMove.castResources?.concerto) < 0;
      // The binding this row cast with (see resolveRowBinding); read by cancels, combos and the Timeline flags.
      const binding = resolveRowBinding(dbMove, currentData, this._unitPrevRow(activeRows, i));
      currentData.input = binding?.input;
      currentData.inputType = binding?.inputType;

      this._applyInheritance(currentData, prevData, accumulatedTime, accumulatedGameTime, team);

      if (i === 0) {
        activeTeam.forEach(charName => {
          if (options.startEnergy) currentData.energy[charName] = resourceCap(charName, 'energy');
          if (options.startConcerto) currentData.concerto[charName] = resourceCap(charName, 'concerto');
        });
        this._primeCombatStart(currentData, team);
      }

      if (prevData.unit && prevData.unit !== currentData.unit) {
        // swapCooldown is in seconds; convert to frames.
        swapBackReadyAt[prevData.unit] = accumulatedTime + secondsToFrames(GAME_DEFAULTS.swapCooldown);
      }

      // Seconds. Multi-charge moves wait only when every charge is in use; cooldowns the cast rule needs wait too.
      const actualCdRemaining = Math.max(
        ContextManager.cooldownRemaining(currentData, currentData.unit, currentData.moveName),
        this._ruleCooldownRemaining(currentData, dbMove, prevData.unit, team)
      );
      const wCD = secondsToFrames(actualCdRemaining);
      let wBusy = 0;
      let busyUntil = unitBusyUntil[currentData.unit] || 0;
      const isOutroCast = !!dbMove.castTypes?.includes('Outro');
      // An Intro cuts the unit's off-field move short.
      const isIntroCast = !!dbMove.castTypes?.includes('Intro');
      const swappedOut = lastRowByUnit[currentData.unit];
      const introCutsSwappedOut = isIntroCast && !!swappedOut && busyUntil > accumulatedTime;
      // Rows cast alongside the previous move don't wait out the unit's own animation, or cut it.
      const castsAlongside = currentData.timing === 'Simultaneous' && i > 0;
      // Swapback cancel: cut the off-field move at its cancel point, or now if past.
      const cutsSwappedOut = swappedOut?._swapCancelAt !== undefined && busyUntil > accumulatedTime && !isOutroCast && !isIntroCast && !castsAlongside;
      // Off-field motion stops: paused time on top of its own animation.
      const swappedOutPaused = swappedOut ? Math.max(0, busyUntil - (swappedOut.timeStart + swappedOut.animationCommitment)) : 0;
      if (cutsSwappedOut) {
        // They push the cancel point back too.
        busyUntil = Math.min(busyUntil, Math.max(accumulatedTime, swappedOut.timeStart + swappedOut._swapCancelAt + swappedOutPaused));
      }
      if (busyUntil > accumulatedTime && !isOutroCast && !isIntroCast && !castsAlongside) {
        wBusy = busyUntil - accumulatedTime;
      }

      let finalWaitTime = Math.max(wCD, wBusy);
      currentData.waitTime = finalWaitTime;
      currentData.cdWaitTime = wCD;
      // A returning unit can land during the wait.
      if (currentData._isReturning && finalWaitTime > 0) {
        currentData.stance = returningStance(currentData, currentData.unit, accumulatedTime + finalWaitTime) || CHARACTER_DEFAULTS.defaultStance;
        currentData.entryStance = currentData.stance;
      }
      // An Animation Lock is waited out back on field: hits landing in it are on-field hits, and the
      // swapped-out move finishes on field (game time it's back, for the Timeline).
      if (wBusy > 0 && wBusy >= wCD) {
        this._preCastOnField = currentData.unit;
        if (swappedOut) swappedOut.backOnFieldAt = accumulatedGameTime;
      }
      if (i > 0) this._decayState(currentData, toFrames(finalWaitTime), toFrames(finalWaitTime), activeTeam, activeRows, team);
      if (cutsSwappedOut || introCutsSwappedOut) this._cutSwappedOutMove(swappedOut, accumulatedTime + finalWaitTime, swappedOutPaused);

      // Wait for queued resource gains to cover a shortfall (not Energy).
      const { waitFrames: resourceWaitFrames, label: resourceWaitLabel } = this._computeCastWait(currentData, dbMove, team, activeTeam, activeRows);
      if (resourceWaitFrames > 0) {
        finalWaitTime += resourceWaitFrames;
        currentData.waitTime = finalWaitTime;
      }

      // The previous row's reaction time, reported here: it's spent before this move.
      const cutReaction = !castsAlongside ? this._cutReaction : null;
      if (!castsAlongside) this._cutReaction = null;

      // Reacting to a gate the next input couldn't be mashed through.
      const reactionWait = this._gateReaction(currentData, accumulatedTime, wCD, accumulatedTime + finalWaitTime, team);
      if (reactionWait.frames > 0) {
        this._decayState(currentData, toFrames(reactionWait.frames), toFrames(reactionWait.frames), activeTeam, activeRows, team);
        finalWaitTime += reactionWait.frames;
        currentData.waitTime = finalWaitTime;
      }

      // Backfill prevData gauges to what's available right before this action.
      if (i > 0) {
        backfillPools(prevData, currentData);
        // Its "after" gauges are set; what its hits add from here lands later.
        prevData._gaugesSettled = true;
        prevData.enemyTune = currentData.enemyTune;
        prevData.enemyMaxTune = currentData.enemyMaxTune;
      }
      // Gauges right before the cast (after any wait), for the row's panels.
      RESOURCE_KEYS.forEach(key => { currentData[beforeKey(key)] = readResource(currentData, key, currentData.unit); });

      if (dbMove.inputType === 'Release' && dbMove.holdConfig && currentData.trackers && currentData.trackers.Hold_Start !== undefined && currentData.trackers.Hold_Unit === currentData.unit) {
        const holdStart = currentData.trackers.Hold_Start;
        holdConfigCache = this._resolveHoldCursor(dbMove.holdConfig || {}, currentData, team);
        const { mode, speed, maxVal } = holdConfigCache;

        let currentBaseStart = accumulatedGameTime + finalWaitTime;
        if (currentData.timing === 'Simultaneous' && i > 0) {
          const userDelay = currentData.manualOffset !== undefined ? currentData.manualOffset : 0;
          currentBaseStart = prevData.gameTimeStart + prevData.gameTimePassed + finalWaitTime + userDelay;
        }

        const accumulated = currentData.trackers.Cursor_Accumulated || 0;
        let holdReleaseDelay = 0;
        let holdReachable = false;
        for (let delay = 0; delay <= GAME_DEFAULTS.holdLookaheadMax; delay += GAME_DEFAULTS.holdLookaheadStep) {
          const checkTime = currentBaseStart + delay;
          const holdDuration = checkTime - holdStart;
          const cursor = CommonUtils.resolveHoldCursorAtTime(accumulated, holdDuration, speed, mode, maxVal);
          if (CommonUtils.isHoldCursorDone(cursor, holdConfigCache)) {
            holdReleaseDelay = delay;
            holdReachable = true;
            break;
          }
        }
        if (currentData.timing === 'Manual') {
          // Manual release: user's value, clamped to [0, auto delay].
          const manualDelay = Math.max(0, currentData.manualOffset || 0);
          const ceilingDelay = holdReachable ? holdReleaseDelay : GAME_DEFAULTS.holdLookaheadMax;
          const appliedDelay = Math.min(manualDelay, ceilingDelay);
          if (appliedDelay > 0) {
            finalWaitTime += appliedDelay;
            currentData.waitTime = finalWaitTime;
            currentData.holdWaitTime = appliedDelay;
            holdWaitReasons.push({ label: 'Manual Hold Wait', valueFrames: toFrames(appliedDelay) });
          }
          // Manual mode: an auto-search miss isn't an error.
        } else if (holdReachable && holdReleaseDelay > 0) {
          finalWaitTime += holdReleaseDelay;
          currentData.waitTime = finalWaitTime;
          currentData.holdWaitTime = holdReleaseDelay;
          holdWaitReasons.push({ label: mode === 'clamp' ? 'Forte Full Wait' : 'Forte Window Wait', valueFrames: toFrames(holdReleaseDelay) });
        } else if (!holdReachable) {
          // Unreachable target; reported by _runValidation.
          currentData._holdUnreachable = mode === 'clamp' ? 'full/empty forte' : 'release window';
        }
      }

      currentData._stanceChanges = this._stanceChanges(currentData, dbMove, team);
      const timings = this._resolveTimings(currentData, dbMove, team);
      let duration = timings.duration;
      let animationCommitment = timings.animationCommitment;
      const nextRow = currentData.nextRow;
      const isSwappingOut =
        isSwapTiming(currentData.timing) ||
        (currentData.timing === 'Auto' && currentData._autoTimingChoice === 'Swap') ||
        (nextRow && nextRow.unit !== currentData.unit && nextRow.unit !== '');

      const incomingUnit = nextRow?.unit && nextRow.unit !== currentData.unit ? nextRow.unit : null;
      let swapCdDelay = 0;
      // An Outro brings the next unit in through its Intro, ignoring swap cooldown.
      if (isSwappingOut && incomingUnit && !isOutroCast) {
        const desiredSwapOutTime = accumulatedTime + finalWaitTime + duration;
        const readyAt = swapBackReadyAt[incomingUnit] ?? 0;
        if (desiredSwapOutTime < readyAt) {
          swapCdDelay = readyAt - desiredSwapOutTime;
          duration += swapCdDelay;
          // The animation plays on during the wait; it only runs longer if the wait outlasts it.
          animationCommitment = Math.max(animationCommitment, duration);
        }
      }

      currentData.baseDuration = timings.baseDuration;
      currentData.duration = duration;
      currentData.animationCommitment = animationCommitment;
      currentData.gameTimePassed = toFrames(duration - frozenFramesWithin(duration, timings.freezeStart, timings.freezeTime));
      currentData.freezeTime = timings.freezeTime;
      currentData.freezeStart = timings.freezeStart;
      currentData.motionStop = timings.motionStop;
      currentData.motionStopStart = timings.motionStopStart;
      currentData.damageTimeframe = timings.damageTimeframe;
      currentData.hitFrameOverrides = timings.hitFrameOverrides;
      currentData.allowedHits = timings.allowedHits;
      currentData._swapCancelAt = timings.swapCancelAt;
      if (!(currentData.timing === 'Simultaneous' && i > 0) && !dbMove.simultaneous) {
        this._cutReaction = timings.reaction > 0 ? { frames: timings.reaction, label: `Reaction Time (${timings.reactionCause} after ${currentData.moveName})` } : null;
      }

      if (dbMove.stanceReq && dbMove.stanceReq !== 'Any') currentData.stance = dbMove.stanceReq;

      // Stance changes that play out before the cancel/swap; the last sets the end stance.
      for (const change of currentData._stanceChanges as TimedStance[]) {
        if (currentData.duration >= change.frame) currentData.stance = change.stance;
      }

      if (currentData.timing === 'Simultaneous' && i > 0) {
        // Offset from the end of the previous move; unset (or before its start): starts with it.
        const baseTimeStart = prevData.timeStart + prevData.duration + finalWaitTime;
        const baseGameTimeStart = prevData.gameTimeStart + prevData.gameTimePassed + finalWaitTime;
        if (currentData.manualOffset === undefined || baseTimeStart + currentData.manualOffset <= prevData.timeStart) {
          currentData.manualOffset = prevData.timeStart - baseTimeStart;
          currentData.timeStart = prevData.timeStart;
          currentData.gameTimeStart = prevData.gameTimeStart;
        } else {
          currentData.timeStart = baseTimeStart + currentData.manualOffset;
          currentData.gameTimeStart = baseGameTimeStart + currentData.manualOffset;
        }
        currentData.totalRealTimeCost = currentData.duration;
        currentData.totalGameTimeCost = currentData.gameTimePassed;
      } else {
        currentData.timeStart = accumulatedTime + finalWaitTime;
        currentData.gameTimeStart = accumulatedGameTime + finalWaitTime;
        currentData.totalRealTimeCost = finalWaitTime + currentData.duration;
        currentData.totalGameTimeCost = finalWaitTime + currentData.gameTimePassed;
        accumulatedTime = currentData.timeStart + currentData.duration;
        accumulatedGameTime = currentData.gameTimeStart + currentData.gameTimePassed;
      }

      // Stance changes still to come in the animation that plays out off-field after a swap.
      const offFieldChanges = (currentData._stanceChanges as TimedStance[])
        .filter(change => change.frame > currentData.duration && change.frame <= currentData.animationCommitment);
      currentData._offFieldStance = offFieldChanges.length > 0 ? { start: currentData.timeStart, changes: offFieldChanges } : undefined;

      // A simultaneous-only move has no animation: it leaves the unit's current one in place.
      if (!dbMove.simultaneous) {
        unitBusyUntil[currentData.unit] = currentData.timeStart + currentData.animationCommitment;
      }
      this._applyMotionStop(currentData, unitBusyUntil, lastRowByUnit, animationByUnit);
      if (!dbMove.simultaneous) {
        lastRowByUnit[currentData.unit] = currentData;
        const animationEnd = currentData.timeStart + currentData.animationCommitment;
        if (animationEnd >= (animationByUnit[currentData.unit]?.end ?? -Infinity)) {
          animationByUnit[currentData.unit] = { row: currentData, end: animationEnd };
        }
      }
      const baseActDur = timings.baseDuration;

      // Integer frames; no epsilon needed.
      const reasons: any[] = [];
      if (wCD > 0) reasons.push({ label: 'Waiting for Skill CD', valueFrames: wCD });
      if (wBusy > 0) reasons.push({ label: 'Animation Lock', valueFrames: toFrames(wBusy) });
      if (resourceWaitFrames > 0) reasons.push({ label: resourceWaitLabel || 'Waiting for Resource', valueFrames: toFrames(resourceWaitFrames) });
      if (cutReaction) reasons.push({ label: cutReaction.label, valueFrames: cutReaction.frames });
      if (reactionWait.frames > 0) reasons.push({ label: reactionWait.label, valueFrames: toFrames(reactionWait.frames) });
      reasons.push(...holdWaitReasons);
      if (baseActDur > 0) reasons.push({ label: 'Base Action Duration', valueFrames: toFrames(baseActDur) });
      else reasons.push({ label: 'Instant Cast', valueFrames: toFrames(0) });

      if (currentData.timing === 'Simultaneous' && i > 0) {
        currentData.offset = currentData.manualOffset;
        reasons.push({
          label: 'Parallel Execution Start',
          valueFrames: toFrames(currentData.offset),
          isNegative: currentData.offset < 0
        });
      } else {
        const unadjustedDur = duration - swapCdDelay;
        const timingDiff = unadjustedDur - baseActDur - (timings.reaction ?? 0);
        const netTimingChange = timingDiff + swapCdDelay + (cutReaction?.frames ?? 0);
        const label = timingLabel(currentData);

        if (timingDiff < 0) reasons.push({ label: `${label} Time Saved`, valueFrames: toFrames(timingDiff), isNegative: true });
        else if (timingDiff > 0) reasons.push({ label: `${label} Penalty`, valueFrames: toFrames(timingDiff) });
        if (swapCdDelay > 0) reasons.push({ label: `Swap Cooldown Delay (${incomingUnit})`, valueFrames: toFrames(swapCdDelay) });
        const rawOffset = finalWaitTime + netTimingChange;
        currentData.offset = toFrames(rawOffset);
      }
      currentData.offsetReasons = reasons;

      const isRelease = dbMove.inputType === 'Release' || dbMove.holdConfig;
      const isHolding =
        currentData.trackers &&
        currentData.trackers.Hold_Start !== undefined &&
        currentData.trackers.Hold_Unit === currentData.unit;
      if (isRelease || isHolding) {
        const hold = holdConfigCache
          ?? this._resolveHoldCursor(
            dbMove.holdConfig || DataLoader.findHoldReleaseConfig(currentData.unit, currentData.trackers?.Hold_Input) || {},
            currentData,
            team
          );
        const { config, mode, speed, maxVal, center, size } = hold;
        // Repeat-style holds (no holdConfig) have no cursor.
        if (config && Object.keys(config).length > 0) {
          if (!currentData.trackers) currentData.trackers = {};
          // Clamp has no window.
          if (mode !== 'clamp') {
            currentData.trackers.Forte_Win_Center = center;
            currentData.trackers.Forte_Win_Size = size;
          }

          if (isHolding) {
            const holdDuration = currentData.gameTimeStart - currentData.trackers.Hold_Start;
            const accumulated = currentData.trackers.Cursor_Accumulated || 0;
            const finalCursor = CommonUtils.resolveHoldCursorAtTime(accumulated, holdDuration, speed, mode, maxVal);
            currentData.forteCursorPos = finalCursor;
            currentData.forteWinCenter = center;
            currentData.forteWinSize = size;
            // Read by IsInHoldWindow.
            currentData.isInForteWindow = CommonUtils.isHoldCursorDone(finalCursor, hold);
            currentData.trackers.Cursor_Pos = finalCursor;

            // Clamp: cursor is the forte value; keep the pool in sync.
            if (mode === 'clamp') {
              const slot = config.forteSlot || MECHANICS_NOTATION.HOLD_DEFAULTS.FORTE_SLOT;
              if (!currentData[slot]) currentData[slot] = {};
              currentData[slot][currentData.unit] = finalCursor;
            }
          }
        }
      }

      // Pre-cast snapshot for the row's panels.
      if (this._run.dropdownSnapshots) {
        currentData.dropdownState = dropdownSnapshot(currentData);
      }

      this._runValidation(currentData, prevData, team, dbMove);

      this._preCastOnField = undefined;
      this._evaluateMechanics(currentData, activeTeam, activeRows, i, team, dbMove);
      // Cast during another move, so it doesn't become @Self.PrevAction.
      if (!dbMove.simultaneous) this._resolveComboWindows(currentData, dbMove, team);
      // Spam-click indicator; after the row's state is final.
      currentData.priority = this._resolvePriority(dbMove, currentData, currentData.unit, team);
      currentData.resistPriority = this._priorityAt(dbMove, 0, currentData, currentData.unit, team);
    }

    const emptyRow = activeRows[activeRows.length - 1];
    if (activeRows.length > 1) {
      const lastActive = activeRows[activeRows.length - 2];
      this._applyInheritance(emptyRow, lastActive, accumulatedTime, accumulatedGameTime, team);
      emptyRow.prevRow = lastActive;
      emptyRow.gameTimeStart = accumulatedGameTime;
      emptyRow.timeStart = accumulatedTime;
    }
    if (this._run.dropdownSnapshots) emptyRow.dropdownState = plainCopy(emptyRow, ROW_LINK_KEYS);

    // Flush hits still queued after the last row (repeats, since hits can queue procs).
    this._preCastOnField = undefined;
    const flushContext = activeRows[activeRows.length - 1];
    for (let guard = 0; this.damageQueue.length > 0 && guard < 1000; guard++) {
      const lastHitAt = Math.max(...this.damageQueue.map(hit => hit.executeAt));
      const window = toFrames(Math.max(0, lastHitAt - this.currentGlobalRealTime));
      this._decayState(flushContext, window, window, activeTeam, activeRows, team);
    }

    this.isRecalculating = false;
    return activeRows;
  }

  // Loop start: override, or main DPS's first normal Outro (skipping Hold-Repeat blocks).
  // The Loop Start marker's row, else the row after the main DPS's normal Outro. Until that row exists the
  // opener isn't done: after the last row (all opener, no loop).
  findLoopStart(rows: any[], mainDps: string | undefined, collapseMap?: number[]): { index: number; isOverride: boolean } {
    const overrideIndex = rows.findIndex(r => r.loopStartOverride === true && !!r.unit);
    if (overrideIndex !== -1) return { index: overrideIndex, isOverride: true };

    let end = rows.length;
    while (end > 0 && !rows[end - 1]?.unit) end--;
    if (mainDps) {
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (isMainDpsOutro(row, mainDps)) {
          if (collapseMap && collapseMap.lastIndexOf(collapseMap[i]) !== i) continue;
          const next = i + 1;
          if (next < rows.length && rows[next]?.unit) return { index: next, isOverride: false };
          return { index: end, isOverride: false };
        }
      }
    }
    return { index: end, isOverride: false };
  }

  // Legality check: simulates opener + 2 loop reps and inspects the second.
  analyzeLoop(
    rows: any[],
    team: any[] = [],
    options: RunOptions = {},
    enemyConfig: EnemyStats = ENEMY_DEFAULTS,
    loopStartIndex: number = 0
  ): { errors: string[]; warnings: string[] } {
    // Ending Rotation rows don't repeat.
    const { openerRows, loopTemplate } = splitLoopSegments(rows.filter(r => r && r.unit), loopStartIndex, true);
    if (loopTemplate.length === 0) return { errors: [], warnings: [] };

    if (loopTiming(openerRows, loopTemplate).loopDuration === 0) {
      return { errors: ['Loop has no duration — cannot repeat.'], warnings: [] };
    }

    const extendedContent = [...openerRows, ...loopTemplate, ...loopTemplate];
    const extendedResult = this.recalculateState(toRunInput(extendedContent), team, { ...options, mode: 'lean' }, enemyConfig);

    // Second rep, excluding the trailing blank row.
    return this.loopIssues(extendedResult, openerRows.length + loopTemplate.length, extendedContent.length);
  }

  /** Issues in loop rows [from, to) of a run with at least one earlier rep. */
  loopIssues(runRows: any[], from: number, to: number): { errors: string[]; warnings: string[] } {
    const errors: string[] = [];
    const warnings: string[] = [];

    for (let i = from; i < to; i++) {
      const row = runRows[i];
      const moveName = row.moveName || row.action;

      (row.errorMsgs || []).forEach((msg: string) => errors.push(`${moveName}: ${msg}`));

      // Cooldown waits aren't illegal.
      const cooldownWarning = this._cooldownWaitWarning(row, moveName);
      if (cooldownWarning) warnings.push(cooldownWarning);
      (row.warningMsgs || []).forEach((msg: string) => {
        if (/^Combo requirement not met/.test(msg) || msg.startsWith(TUNE_PROMPT_MISSING) || /out of the required .* (Resonance Energy|Forte \d+|Tune)/.test(msg)) {
          warnings.push(`${moveName}: ${msg}`);
        }
      });
    }

    return { errors, warnings };
  }

  // Per-run copy of a move, or null.
  _getModifiedMoveData(actionId: string): MechanicNode | null {
    if (!actionId) return null;
    const cached = this._moveDataCache.get(actionId);
    if (cached !== undefined) return cached;

    let rawMove = DataLoader.mechanicsDB[actionId] || null;
    if (!rawMove) {
      const matchKey = Object.keys(DataLoader.mechanicsDB).find(k =>
        k.startsWith(actionId + '_') && !DataLoader.mechanicsDB[k].isPassive
      );
      if (matchKey) rawMove = DataLoader.mechanicsDB[matchKey];
    }
    if (!rawMove) {
      this._moveDataCache.set(actionId, null);
      return null;
    }

    const { _compiledRule, ...safeData } = rawMove as any;
    const patchedMove = cloneJson(safeData);
    if (_compiledRule && typeof _compiledRule.evaluate === 'function') {
      patchedMove._compiledRule = _compiledRule;
    }
    this._moveDataCache.set(actionId, patchedMove);
    return patchedMove;
  }

  // Before the first row: its unit is already on field, so starting on any slot isn't a swap.
  _startData(activeRows: any[], team: any[]): any {
    return this._getDefaultData(activeRows.find(row => row.unit)?.unit || team[0]?.character);
  }

  // `mainUnit`: on-field before row 0.
  _getDefaultData(mainUnit: string = ''): any {
    return {
      unit: mainUnit, action: '', timing: 'Auto', offset: 0,
      energy: {}, concerto: {}, hp: {}, trackers: {},
      cooldowns: {}, chargeCooldowns: {}, activeBuffs: {}, unitCombos: {},
      timeStart: 0, gameTimeStart: 0, duration: 0, gameTimePassed: 0
    };
  }

  _setupEventBoard(team: any[] = []): string[] {
    EventManager.reset();
    const activeTeam = teamCharacters(team);
    getMechanicOwners(team).forEach(owner => {
      const keys = DataLoader.mechanicsIndex[owner.name] || [];
      if (keys.length === 0) {
        const directNode = owner.allowDirectNode && MechanicKey.findNode(DataLoader.mechanicsDB, owner.name);
        if (directNode && owner.listens(directNode, owner.name)) {
          EventManager.registerMechanic(owner.transform ? owner.transform(directNode) : directNode, owner.equipper, undefined, owner.name);
        }
        return;
      }
      keys.forEach(key => {
        const mech = DataLoader.mechanicsDB[key];
        if (!mech || !owner.listens(mech, key)) return;
        EventManager.registerMechanic(owner.transform ? owner.transform(mech) : mech, owner.equipper, key, owner.name);
      });
    });

    return activeTeam;
  }

  _applyInheritance(currentData: any, prevData: any, realTime: number, currentTime: number, team: any[]): void {
    if (!prevData) return;
    currentData.unitCombos = { ...(prevData.unitCombos || {}) };
    const defaultBossHp = this._enemyConfig.hp > 0 ? this._enemyConfig.hp : ENEMY_DEFAULTS.hp;
    currentData.enemyMaxHp = prevData.enemyMaxHp ?? defaultBossHp;
    currentData.enemyHp = prevData.enemyHp ?? currentData.enemyMaxHp;
    currentData.enemyMaxTune = prevData.enemyMaxTune ?? ENEMY_DEFAULTS.maxTune;
    currentData.enemyTune = prevData.enemyTune ?? 0;
    inheritPools(currentData, prevData);

    currentData.trackers = structuredClone(prevData.trackers || {});
    for (const key in currentData.trackers) {
      if (key.endsWith('_Delta')) delete currentData.trackers[key];
    }

    currentData.cooldowns = structuredClone(prevData.cooldowns || {});
    currentData.chargeCooldowns = structuredClone(prevData.chargeCooldowns || {});
    currentData.activeBuffs = structuredClone(prevData.activeBuffs || {});

    // Drop the outgoing unit's removeOnSwap buffs (OnBuffRemove fires later).
    if (prevData._outroRemovedBuffs) currentData._swapRemovedBuffs = [...prevData._outroRemovedBuffs];
    if (prevData.unit && currentData.unit && currentData.unit !== prevData.unit) this._dropUntilSwapBuffs(currentData, prevData.unit, '_swapRemovedBuffs');

    currentData.heldBuffs = structuredClone(prevData.heldBuffs || []);
    if (prevData.pendingNextBuffs && prevData.pendingNextBuffs.length > 0 && currentData.unit) {
      const activeTeam = teamCharacters(team);
      const buffStart = this._outroBuffStart(currentData, currentData, team);
      prevData.pendingNextBuffs.forEach(({ startsOnIntro, ...eff }: any) => {
        const nextEff = isNextTarget(eff.target) ? { ...eff, target: currentData.unit, appliesTo: '@Next' } : eff;
        if (startsOnIntro && buffStart > 0) {
          currentData.heldBuffs.push({ effect: nextEff, unit: eff.provider || prevData.unit, startsIn: framesToSeconds(buffStart) });
          return;
        }
        this._processEffect(nextEff, currentData, eff.provider || prevData.unit, activeTeam, [], currentData.arrayIndex, team);
      });
    }

    currentData.timeScales = structuredClone(prevData.timeScales || {});
    // Per-unit stance: midair persists through the combo window; otherwise inherit the outgoing stance.
    currentData.unitStances = { ...(prevData.unitStances || {}) };
    currentData.unitOffFieldStances = { ...(prevData.unitOffFieldStances || {}) };
    if (prevData.unit) {
      currentData.unitStances[prevData.unit] = prevData.stance || CHARACTER_DEFAULTS.defaultStance;
      currentData.unitOffFieldStances[prevData.unit] = prevData._offFieldStance;
    }
    if (prevData.unit && currentData.unit && currentData.unit !== prevData.unit) {
      const isIntro = currentData.castTypes?.includes('Intro');
      const myCombo = prevData.unitCombos?.[currentData.unit];
      const isDuringCombo = myCombo && currentTime <= myCombo.expiration;
      currentData._isReturning = !!isDuringCombo && !isIntro;
      const swapInStance = isDuringCombo ? returningStance(currentData, currentData.unit, realTime) : prevData.stance;
      currentData.stance = (!isIntro && swapInStance) || CHARACTER_DEFAULTS.defaultStance;
    } else {
      currentData.stance = prevData.stance || CHARACTER_DEFAULTS.defaultStance;
    }
    // Starting stance, for validation.
    currentData.entryStance = currentData.stance;
    this._logTimeline(currentData);
  }

  _primeCombatStart(firstRowData: any, team: any[]): void {
    const activeTeam = teamCharacters(team);
    const passives = [
      ...EventManager.emit('OnStart', new Set(), firstRowData, firstRowData.unit, team),
      ...EventManager.emit('ALWAYS', new Set(), firstRowData, firstRowData.unit, team)
    ];

    passives.forEach(eff => {
      const owner = eff.provider || eff.source || firstRowData.unit;
      this._processEffect(eff, firstRowData, owner, activeTeam, [], 0, team);
    });
  }

  // Resolves a numeric or DSL field; NaN if unreadable.
  _resolveNumber(val: unknown, currentData: any, unit: string, team: any[]): number {
    return parseFloat(String(isDslExpr(val) ? this._resolveDynamicMath(val, currentData, unit, team) : val));
  }

  // Resolves a frames field to whole frames; `fallback` when unset.
  _resolveFrames(val: unknown, currentData: any, unit: string, team: any[], fallback: Frames): Frames {
    return val === undefined ? fallback : roundFrames(this._resolveNumber(val, currentData, unit, team));
  }

  // Resolved hitFrames; undefined entries are spread evenly.
  _hitFrameOverrides(move: MechanicNode, currentData: any, unit: string, team: any[]): Array<number | undefined> {
    return (move.hitFrames || []).map(v => (v === null || v === undefined || v === '' ? undefined : this._resolveFrames(v, currentData, unit, team, toFrames(0))));
  }

  _resolveComboWindows(currentData: any, dbMove: MechanicNode, team: any[]): void {
    if (!currentData.action) return;

    // Every cast sets @Self.PrevAction and refreshes the combo window.
    const postMoveWindow = this._resolveFrames(dbMove.comboWindow, currentData, currentData.unit, team, toFrames(GAME_DEFAULTS.comboWindow));
    currentData.unitCombos[currentData.unit] = {
      action: currentData.action,
      expiration: currentData.gameTimeStart + currentData.animationCommitment + postMoveWindow
    };
  }

  // The unit's previous row (Simultaneous rows skipped), or null after a swap.
  _unitPrevRow(rows: any[], index: number): any {
    for (let j = index - 1; j >= 0; j--) {
      const row = rows[j];
      if (!row?.unit) continue;
      if (row.unit !== rows[index]?.unit) return null;
      if (row.timing !== 'Simultaneous') return row;
    }
    return null;
  }

  _resolvePriority(move: MechanicNode, currentData: any, unit: string, team: any[]): number {
    return this._resolveNumber(move.priority, currentData, unit, team) || 0;
  }

  // Priority `time` frames into the move: its last priorityTimeline step by then, else `priority`.
  _priorityAt(move: MechanicNode, time: number, currentData: any, unit: string, team: any[]): number {
    const step = sortedPrioritySteps(move).filter(s => s.time <= time).pop();
    return step ? this._resolveNumber(step.priority, currentData, unit, team) || 0 : this._resolvePriority(move, currentData, unit, team);
  }

  // Cuts an off-field move at `cutAt`, dropping unlanded hits.
  _cutSwappedOutMove(row: any, cutAt: number, paused: number): void {
    const before = this.damageQueue.length;
    this.damageQueue = this.damageQueue.filter(hit => !(hit.originRow === row && !hit.isProc && hit.executeAt > cutAt));
    row.allowedHits = Math.max(0, (row.allowedHits ?? 0) - (before - this.damageQueue.length));
    // Its own animation time; the Timeline adds the pauses back.
    row.animationCommitment = toFrames(Math.max(row.duration || 0, cutAt - row.timeStart - paused));
    row._swapCancelAt = undefined;
  }

  // Motion stop pauses every other mid-move unit; recorded as motionStopPauses for the Timeline.
  _applyMotionStop(
    currentData: any,
    unitBusyUntil: Record<string, number>,
    lastRowByUnit: Record<string, any>,
    animationByUnit: Record<string, { row: any; end: number }>
  ): void {
    const motionStop = currentData.motionStop || 0;
    if (motionStop <= 0) return;
    // From motionStopStart frames into the move.
    const start = currentData.motionStopStart || 0;
    const pauseAt = currentData.timeStart + start;
    const freeze = (span: number) => frozenFramesWithin(span, currentData.freezeStart || 0, currentData.freezeTime || 0);
    const visibleFrames = toFrames(motionStop - (freeze(start + motionStop) - freeze(start)));
    for (const [unit, latestRow] of Object.entries(lastRowByUnit)) {
      if (unit === currentData.unit) continue;
      const animation = animationByUnit[unit];
      const isAnimating = !!animation && animation.end > pauseAt;
      const hasPendingHits = this.damageQueue.some(hit => hit.origin.caster === unit);
      if (!isAnimating && !hasPendingHits) continue;
      if ((unitBusyUntil[unit] || 0) > pauseAt) unitBusyUntil[unit] += motionStop;
      // Extends the paused move and its unit's lock.
      if (isAnimating) {
        animation.end += motionStop;
        if (animation.row._offFieldStance) animation.row._offFieldStance.start += motionStop;
        unitBusyUntil[unit] = Math.max(unitBusyUntil[unit] || 0, animation.end);
      }
      if (visibleFrames > 0) {
        const row = isAnimating ? animation.row : latestRow;
        (row.motionStopPauses ||= []).push({ gameTime: currentData.gameTimeStart + start - freeze(start), frames: visibleFrames, by: currentData.unit, moveName: currentData.moveName });
      }
    }
  }

  _resolveTimings(currentData: any, moveData: MechanicNode, team: any[]): any {
    const timing = parseTiming(currentData.timing);
    const unitName = currentData.unit;
    const resolveFrames = (val: unknown, fallback: Frames): Frames => this._resolveFrames(val, currentData, unitName, team, fallback);

    const actionDuration = resolveFrames(moveData.actionDuration, toFrames(0));
    const freezeTime = resolveFrames(moveData.freezeTime, toFrames(0));
    const freezeStart = resolveFrames(moveData.freezeStart, toFrames(0));
    const motionStop = resolveFrames(moveData.motionStop, toFrames(0));
    const motionStopStart = resolveFrames(moveData.motionStopStart, toFrames(0));
    // Swaps go by the no-swap lock (swapTiming), never by cancel timings.
    const swapDuration = toFrames(Math.max(resolveFrames(moveData.swapTiming, toFrames(0)), GAME_DEFAULTS.swapTime));
    const hitCount = Array.isArray(moveData.hitMults) ? moveData.hitMults.length : 0;


    // No rule: next move must outrank this one on a different input (as each row cast it). Swaps aren't cancels.
    const ownBinding = bindingKey(currentData);
    const castNext = nextCastRow(currentData);
    const castNextMove = castNext?.action ? this._getModifiedMoveData(castNext.action) : null;
    const isNextSwapOut = isSwapOut(currentData);
    // Priority of `other` as cast from `otherRow`: @Move reads that row, everything else the current state.
    const priorityOf = (other: MechanicNode, otherRow: any): number => this._resolvePriority(other, otherRow
      ? { ...currentData, action: otherRow.action, moveUnit: otherRow.unit, prevRow: otherRow.prevRow, nextRow: otherRow.nextRow }
      : currentData, otherRow?.unit, team);
    // `other` (cast with `otherBinding` from `otherRow`) outranks this move `time` frames in, on a different input.
    const outranksAt = (other: MechanicNode | null, otherBinding: InputBinding | null, otherRow: any, time: number) => !!other
      && bindingKey(otherBinding) !== ownBinding
      && priorityOf(other, otherRow) > this._priorityAt(moveData, time, currentData, unitName, team);
    const nextBinding = resolveRowBinding(castNextMove, castNext || {}, castNext?.unit === unitName && currentData.timing !== 'Simultaneous' ? currentData : null);
    const nextCancelsAt = (time: number) => !isNextSwapOut && outranksAt(castNextMove, nextBinding, castNext, time);
    // Reaction time for a cut into `other`: none when its input can be mashed early.
    const resist = this._priorityAt(moveData, 0, currentData, unitName, team);
    const reactsInto = (other: MechanicNode | null, otherBinding: InputBinding | null, otherRow: any): boolean =>
      !!other && !isMashable(ownBinding, resist, bindingKey(otherBinding), priorityOf(other, otherRow));
    const reactionInto = (other: MechanicNode | null, otherBinding: InputBinding | null, otherRow: any): Frames =>
      reactsInto(other, otherBinding, otherRow) ? this._reactionFrames : toFrames(0);
    // Pressed early, `other` would cut this move short: it outranks it somewhere before `end`.
    const cutsEarly = (other: MechanicNode | null, otherBinding: InputBinding | null, otherRow: any, end: number) =>
      [0, ...sortedPrioritySteps(moveData).map(s => s.time)].some(t => t < end && outranksAt(other, otherBinding, otherRow, t));
    const nextReacts = reactsInto(castNextMove, nextBinding, castNext);
    const nextReaction = nextReacts ? this._reactionFrames : toFrames(0);
    // Full into a ready input that would cut it: timed against the end, so the reaction time.
    // A gated one (cooldown, resource) is ignored early; the next row reacts to its gate instead.
    const nextRule = castNextMove?.triggerRule?.trim();
    const nextReady = !!castNextMove && castNext.unit === unitName
      && ContextManager.cooldownRemaining(currentData, unitName, castNextMove.name || '') <= 0
      && this._resourceBlockers(currentData, castNextMove, team).length === 0
      && (!nextRule || !!this._evaluateRule(castNextMove, nextRule, { ...currentData, action: castNext.action }, unitName, team, rowStartEvents(castNext.action, castNextMove, unitName, unitName)));
    const fullReacts = !isNextSwapOut && nextReady && cutsEarly(castNextMove, nextBinding, castNext, actionDuration);
    const fullReaction = fullReacts ? this._reactionFrames : toFrames(0);

    // A cancel rule is checked against the events its cancel fires: the next row's cast (and swap).
    const nextEvents = castNext?.action && castNextMove ? rowStartEvents(castNext.action, castNextMove, castNext.unit, unitName) : [];
    // The move's windows open to a cast: by the window's own rule, else where the cast outranks the move.
    const openWindows = (outranks: (time: number) => boolean, events: RuleEvent[], react: Frames): OpenWindow[] =>
      (moveData.cancelTimings || []).flatMap((ct, index) => {
        const isOpen = ct.triggerRule?.trim() ? !!this._evaluateRule(ct, ct.triggerRule, currentData, unitName, team, events) : outranks(ct.time);
        return isOpen ? [{ index, time: ct.time, at: toFrames(ct.time + react), hits: ct.hits ?? Infinity, reaction: react, jcc: !!ct.jcc }] : [];
      });

    const validCancels = isNextSwapOut ? [] : openWindows(nextCancelsAt, nextEvents, nextReaction);
    // A priority drop opens a cancel for anything that now outranks the move.
    const authoredCancelCount = moveData.cancelTimings?.length ?? 0;
    sortedPrioritySteps(moveData).forEach((step, idx) => {
      if (step.time > 0 && step.time < actionDuration && nextCancelsAt(step.time)) {
        validCancels.push({ index: authoredCancelCount + idx, time: toFrames(step.time), at: toFrames(step.time + nextReaction), hits: Infinity, reaction: nextReaction, jcc: false });
      }
    });

    // Swap + Cancel: swap out, then the unit's next move cancels this one off-field.
    const returnAction = isNextSwapOut && unitName ? currentData.nextUnitActions?.[unitName] : undefined;
    const returnMoveData = returnAction ? this._getModifiedMoveData(returnAction) : null;
    let swapCancels: OpenWindow[] = [];
    if (isNextSwapOut && returnMoveData) {
      // The swap out, then the returning move's cast.
      const swapCancelEvents = [...nextEvents, ...rowStartEvents(returnAction, returnMoveData, unitName, castNext.unit)];
      const returnBinding = resolveRowBinding(returnMoveData, {}, null);
      let returnRow = currentData.nextRow;
      while (returnRow && returnRow.unit !== unitName) returnRow = returnRow.nextRow;
      const returnOutranks = (time: number) => outranksAt(returnMoveData, returnBinding, returnRow, time);
      const returnReaction = reactionInto(returnMoveData, returnBinding, returnRow);
      swapCancels = openWindows(returnOutranks, swapCancelEvents, returnReaction);
      // Priority: from the frame the returning move starts to outrank it (frame 0 or a priority step).
      const steps = sortedPrioritySteps(moveData);
      [...new Set([0, ...steps.map(s => s.time)])].forEach((time, i, times) => {
        if (time >= actionDuration || !returnOutranks(time) || (i > 0 && returnOutranks(times[i - 1]))) return;
        // A step's own index, as on field; frame 0 without a step after them.
        const stepIdx = steps.findIndex(s => s.time === time);
        const index = authoredCancelCount + (stepIdx >= 0 ? stepIdx : steps.length);
        swapCancels.push({ index, time: toFrames(time), at: toFrames(time + returnReaction), hits: Infinity, reaction: returnReaction, jcc: false });
      });
      swapCancels.sort((a, b) => a.at - b.at);
    }

    const cancelTimeForAnimation = validCancels.length > 0
      ? validCancels.reduce((prev, curr) => prev.time < curr.time ? prev : curr).time
      : actionDuration;

    const tfStart = resolveFrames(moveData.damageTimeframe?.start, toFrames(0));
    const tfEnd = resolveFrames(moveData.damageTimeframe?.end, cancelTimeForAnimation);

    const hitFrameOverrides = this._hitFrameOverrides(moveData, currentData, unitName, team);
    const hitOffsets = hitFrameOffsets(hitCount, tfStart, tfEnd, hitFrameOverrides);
    const getHitTimeOffset = (idx: number): Frames => hitOffsets[idx] ?? tfEnd;

    let capEnergyHitIdx = -1;
    let capConcertoHitIdx = -1;
    if (moveData.hitResources && unitName) {
      const erMult = energyRegenMult(currentData, unitName, team);
      const resolve = (v: unknown) => this._resolveNumber(v, currentData, unitName, team);
      capEnergyHitIdx = capHitIndex(currentData, unitName, 'energy', moveData, hitCount, amount => (amount > 0 ? amount * erMult : amount), resolve);
      capConcertoHitIdx = capHitIndex(currentData, unitName, 'concerto', moveData, hitCount, amount => amount, resolve);
    }

    const availableTimings: any[] = [
      { val: 'Auto', label: 'Auto', title: 'Quickest valid timing for all hits', detail: 'all hits' },
      { val: 'Full', label: 'Full', title: `Duration: ${formatFramesAsSeconds(actionDuration)} | All Hits`, detail: `${formatFramesAsSeconds(actionDuration)} · ${hitsText(hitCount)}` }
    ];
    availableTimings.push({ val: 'Swap', label: 'Swap', title: `Duration: ${formatFramesAsSeconds(swapDuration)}`, detail: formatFramesAsSeconds(swapDuration) });
    if (capEnergyHitIdx !== -1) {
      availableTimings.push({
        val: `Cap_Energy_${capEnergyHitIdx}`,
        label: 'Cap Energy',
        title: `Cancel at Hit ${capEnergyHitIdx + 1} (${formatFramesAsSeconds(getHitTimeOffset(capEnergyHitIdx))}) the frame Energy reaches max`,
        detail: `${formatFramesAsSeconds(getHitTimeOffset(capEnergyHitIdx))} · ${hitsText(capEnergyHitIdx + 1)}`
      });
    }
    if (capConcertoHitIdx !== -1) {
      availableTimings.push({
        val: `Cap_Concerto_${capConcertoHitIdx}`,
        label: 'Cap Concerto',
        title: `Cancel at Hit ${capConcertoHitIdx + 1} (${formatFramesAsSeconds(getHitTimeOffset(capConcertoHitIdx))}) the frame Concerto reaches max`,
        detail: `${formatFramesAsSeconds(getHitTimeOffset(capConcertoHitIdx))} · ${hitsText(capConcertoHitIdx + 1)}`
      });
    }
    // JCC: after a jump that cut the unit's last move at a cancel window marked jcc, the follow-up can cut the
    // jump on frame 0, before lift-off (jump, basic or buffered heavy, then the next move).
    const prevCast = prevCastRow(currentData);
    const canJcc = !!moveData.castTypes?.includes('Jump') && prevCast?.unit === unitName && !!prevCast._jccWindow && !isNextSwapOut && castNext?.unit === unitName;
    if (canJcc) availableTimings.push({ val: 'JCC', label: 'JCC', title: 'The next move cuts the jump on frame 0, before lift-off', detail: 'frame 0' });
    validCancels.forEach((vc, i) => {
      const label = validCancels.length === 1 ? 'Cancel' : `Cancel ${i + 1}`;
      const title = `Duration: ${formatFramesAsSeconds(vc.at)}` + (vc.hits !== Infinity ? ` | Hits: ${vc.hits}` : ` | All Hits`);
      availableTimings.push({ val: `Cancel_${vc.index}`, label, title, detail: `${formatFramesAsSeconds(vc.at)} · ${vc.hits === Infinity ? 'all hits' : hitsText(vc.hits)}` });
    });
    swapCancels.forEach((sc, i) => {
      const label = swapCancels.length === 1 ? 'Swap + Cancel' : `Swap + Cancel ${i + 1}`;
      const title = `Swap out at ${formatFramesAsSeconds(swapDuration)}; swapped back, ${returnMoveData?.name ?? 'the next move'} cancels what's left of it at ${formatFramesAsSeconds(sc.at)} or on the swap back, if later`;
      availableTimings.push({ val: `SwapCancel_${sc.index}`, label, title, detail: sc.time > 0 ? `${formatFramesAsSeconds(sc.at)} or swap back` : 'on swap back' });
    });
    // Into the Outro: optionally swap on the move's last hit instead of right away (or at the hit filling Concerto).
    const nextIsOutro = !!castNextMove?.castTypes?.includes('Outro') && castNext?.unit === unitName;
    const outroLastHitAt = nextIsOutro && freezeTime === 0 && hitCount > 0 && capConcertoHitIdx < hitCount - 1
      && outranksAt(castNextMove, nextBinding, castNext, getHitTimeOffset(hitCount - 1))
      ? getHitTimeOffset(hitCount - 1) : undefined;
    if (outroLastHitAt !== undefined) {
      const at = formatFramesAsSeconds(toFrames(Math.max(outroLastHitAt + this._reactionFrames, swapDuration)));
      availableTimings.push({
        val: 'Outro_LastHit',
        label: 'Outro at Last Hit',
        title: `Swap into the Outro on the last hit, at ${at} (or the swap time, if later), instead of right away`,
        detail: `${at} · ${hitsText(hitCount)}`
      });
    }
    const instantCancelTime = toFrames(GAME_DEFAULTS.instantCancelTime);
    // Any move the next one can cancel, with or without authored cancel windows.
    const canInstantCancel = validCancels.length > 0 || nextCancelsAt(instantCancelTime);
    if (canInstantCancel) {
      availableTimings.push({ val: 'Instant_Cancel', label: 'Instant Cancel', title: `Duration: ${formatFramesAsSeconds(instantCancelTime)} | No Hits`, detail: `${formatFramesAsSeconds(instantCancelTime)} · no hits` });
    }
    if (moveData.simultaneous || moveData.allowSimultaneous) {
      availableTimings.push({ val: 'Simultaneous', label: 'Simultaneous', title: "Executes in parallel anchored to the previous move's start time.", detail: 'parallel' });
    }
    if (moveData.inputType === 'Release' && moveData.holdConfig) {
      availableTimings.push({
        val: 'Manual',
        label: 'Manual',
        title: "Set the hold's wait directly (down to 0) instead of auto-waiting for the forte/window to be reached -- for an early, partial release.",
        detail: 'set wait'
      });
    }
    // Simultaneous-only: parallel, no duration of its own (baseDuration still anchors its default offset).
    if (moveData.simultaneous) {
      currentData.availableTimings = availableTimings.filter(t => t.val === 'Simultaneous');
      return {
        baseDuration: actionDuration, duration: 0, animationCommitment: 0, gameTimePassed: 0, freezeTime: 0, freezeStart: 0, motionStop, motionStopStart,
        damageTimeframe: { start: tfStart, end: tfEnd }, hitFrameOverrides, allowedHits: hitCount
      };
    }
    currentData.availableTimings = availableTimings;

    // Stance the move leaves the unit in when cut at `time`.
    const stanceAt = (time: number): string => {
      let stance = moveData.stanceReq && moveData.stanceReq !== 'Any'
        ? moveData.stanceReq
        : currentData.entryStance || currentData.stance || CHARACTER_DEFAULTS.defaultStance;
      for (const change of currentData._stanceChanges as TimedStance[]) {
        if (time >= change.frame) stance = change.stance;
      }
      return stance;
    };
    // The unit's own next move needs a stance this cut must leave it in.
    const nextStanceReq = castNext?.unit === unitName && castNextMove?.stanceReq !== 'Any' ? castNextMove?.stanceReq : undefined;
    const keepsNextStance = (time: number) => !nextStanceReq || stanceAt(time) === nextStanceReq;

    // Only cancels that, with the reaction time, still end before the full move (and its reaction).
    const fullHitCancels = validCancels.filter(vc => vc.hits >= hitCount && vc.at < actionDuration + fullReaction && keepsNextStance(vc.time));
    const autoCancel = fullHitCancels.length > 0 ? fullHitCancels.reduce((prev, curr) => prev.at < curr.at ? prev : curr) : undefined;

    let duration = actionDuration;
    let animationCommitment = actionDuration;
    let finalHits = hitCount;
    // Reaction time inside `duration`: simulated with this row, reported as the next row's.
    let reaction = toFrames(0);
    // What the reaction is timed against, for the breakdown.
    let reactionCause = 'cancel timing';
    // Cut at `time` (`react` of it the reaction) with `hits` landed. Swapped-out animations play out off-field.
    const cutAt = (time: Frames, hits: number, react = toFrames(0)) => { duration = time; animationCommitment = time; finalHits = hits; reaction = react; };
    let swapCancelAt: Frames | undefined;
    const swapOut = (swapAt: Frames) => {
      duration = swapAt;
      animationCommitment = actionDuration;
      finalHits = hitCount;
    };
    // Cap cuts react to the capping hit; later hits don't land.
    const capAt = (hitIdx: number, resource: string) => {
      cutAt(toFrames(getHitTimeOffset(hitIdx) + this._reactionFrames), hitIdx + 1, this._reactionFrames);
      reactionCause = `${resource} cap hit`;
    };
    // Whether the window cut at is marked jcc: a jump after it can be cut on frame 0.
    let jccWindow = false;
    // Cut at a cancel window; none: the whole move.
    const cutAtWindow = (window = autoCancel) => {
      if (!window) return cutAt(actionDuration, hitCount);
      cutAt(window.at, window.hits, window.reaction);
      jccWindow = window.jcc;
    };
    // Swaps out swapTime after the capping hit, or at the swap lock if later; later hits land off-field.
    const swapOutAt = (hitIdx: number) => swapOut(toFrames(Math.max(getHitTimeOffset(hitIdx) + GAME_DEFAULTS.swapTime, swapDuration)));
    const isCancelTiming = timing.kind === 'Cancel' || timing.kind === 'Instant_Cancel';

    // Into the Outro, never before a no-swap lock of the move's own (mashed through, so no swap time):
    // - after a freeze (a Liberation): when the freeze ends, unless a later hit fills Concerto;
    // - this move's hit fills Concerto: the gate reaction after it, as when waiting on a forte;
    // - Concerto already full: the Outro outranks the move, so only the reaction time, not the swap time;
    // - `atLastHit`: on the move's last hit instead, or the swap time if later.
    // The reaction is spent here; the Outro row adds none.
    const intoOutro = (atLastHit = false) => {
      const ownLock = moveData.swapTiming === DEFAULT_SWAP_TIMING ? 0 : resolveFrames(moveData.swapTiming, toFrames(0));
      const freezeLock = freezeTime > 0 ? Math.max(ownLock, freezeStart + freezeTime) : ownLock;
      const lock = atLastHit ? Math.max(freezeLock, swapDuration) : freezeLock;
      const fillsAt = capConcertoHitIdx !== -1 ? getHitTimeOffset(capConcertoHitIdx) : undefined;
      let at: number;
      let react: number;
      if (atLastHit && outroLastHitAt !== undefined) {
        react = this._reactionFrames;
        at = outroLastHitAt + react;
        reactionCause = 'last hit';
      } else if (fillsAt !== undefined) {
        react = this._gateReactionFrames;
        at = fillsAt + react;
        reactionCause = 'Concerto gate';
      } else {
        react = freezeTime > 0 ? 0 : this._reactionFrames;
        at = react;
        reactionCause = 'Outro priority';
      }
      if (at <= lock) { at = lock; react = 0; }
      swapOut(toFrames(at));
      reaction = toFrames(react);
    };

    if (timing.kind === 'Auto') {
      if (nextIsOutro) {
        intoOutro();
        currentData._autoTimingChoice = capConcertoHitIdx !== -1 ? 'Concerto' : 'Swap';
      } else if (isNextSwapOut) {
        swapOut(swapDuration);
        currentData._autoTimingChoice = 'Swap';
      } else {
        cutAtWindow();
        currentData._autoTimingChoice = autoCancel ? 'Cancel' : 'Full';
      }
    } else if (timing.kind === 'Outro_LastHit' && nextIsOutro) {
      intoOutro(true);
    } else if (timing.kind === 'Swap' || timing.kind === 'SwapCancel' || (isNextSwapOut && isCancelTiming)) {
      // Swaps wait for the swap lock, not cancel timings.
      swapOut(swapDuration);
      // Earliest cancel point for the returning move.
      if (timing.kind === 'SwapCancel') swapCancelAt = swapCancels.find(c => c.index === timing.index)?.at;
    } else if (timing.kind === 'Cap') {
      if (nextIsOutro && timing.resource === 'Concerto') intoOutro();
      else if (isNextSwapOut) swapOutAt(timing.index);
      else capAt(timing.index, timing.resource!);
    } else if (timing.kind === 'Cancel') {
      // Without a number: the first window.
      cutAtWindow(timing.index === -1 ? validCancels[0] : validCancels.find(vc => vc.index === timing.index));
    } else if (timing.kind === 'JCC' && canJcc) {
      cutAt(toFrames(0), 0);
    } else if (timing.kind === 'Instant_Cancel' && canInstantCancel) {
      cutAt(instantCancelTime, 0);
    }
    currentData._jccWindow = jccWindow;

    const isFull = duration === actionDuration && animationCommitment === actionDuration;
    if (isFull) {
      reaction = fullReaction;
      reactionCause = 'different input';
      duration = toFrames(duration + fullReaction);
    }
    // Whether the next input was timed against this cut (Timeline spam flags).
    currentData._reactNext = !isNextSwapOut && timing.kind !== 'Instant_Cancel' && (isFull ? fullReacts : nextReacts);

    return {
      baseDuration: actionDuration,
      duration,
      animationCommitment,
      // Only the freeze inside the move's window pauses game time.
      gameTimePassed: toFrames(duration - frozenFramesWithin(duration, freezeStart, freezeTime)),
      freezeTime,
      freezeStart,
      motionStop,
      motionStopStart,
      damageTimeframe: { start: tfStart, end: tfEnd },
      hitFrameOverrides,
      allowedHits: finalHits,
      swapCancelAt,
      // Before the next input: it can't be mashed early (it would cut the move short).
      reaction,
      reactionCause
    };
  }

  _decayState(
    currentData: any,
    realTimePassed: Frames,
    gameTimePassed: Frames,
    activeTeam: string[],
    activeRows: any[],
    team: any[],
    freezeStart: Frames = toFrames(0)
  ): void {
    if (realTimePassed < 0) return;

    // Decay game time in segments up to each hit. Game time stands still from `freezeStart`
    // for the window's freeze; hits in it share that game time.
    const freezeFrames = Math.max(0, realTimePassed - gameTimePassed);
    const gameTimeAt = (elapsedReal: number) => elapsedReal < freezeStart ? elapsedReal : Math.max(freezeStart, elapsedReal - freezeFrames);
    let gameTimeElapsed = 0;
    const advanceGameTimeTo = (target: number) => {
      const segment = Math.min(target, gameTimePassed) - gameTimeElapsed;
      if (segment <= 0) return;
      // Clock first, so expiries log at the segment's end.
      this.currentGlobalGameTime += segment;
      this._processGameTimeDecay(currentData, toFrames(segment), activeTeam, activeRows, team);
      gameTimeElapsed += segment;
      this._logTimeline(currentData);
      this._buffRanOutAt.clear();
    };

    this._processQueuedHits(currentData, realTimePassed, activeTeam, activeRows, team, elapsedReal => advanceGameTimeTo(gameTimeAt(elapsedReal)), freezeFrames, freezeStart);
    if (freezeFrames > 0) this._lastFreeze = { start: this.currentGlobalRealTime + freezeStart, frames: freezeFrames };
    this.currentGlobalRealTime += realTimePassed;
    advanceGameTimeTo(gameTimePassed);
  }

  // Why `move` can't be cast yet: each cast cost it's short of (not Energy -- that stays a warning),
  // else its own trigger rule if that fails (named by the move). Empty when it's castable.
  _castBlockers(currentData: any, move: MechanicNode, team: any[]): string[] {
    const unit = currentData.unit;
    const blockers = this._resourceBlockers(currentData, move, team);
    if (blockers.length > 0) return blockers;
    const rule = castRule(move);
    if (!rule || move.isPassive) return [];
    // Checked as _runValidation checks it.
    const events = rowStartEvents(currentData.action, move, unit, currentData.prevRow?.unit);
    const passed = this._evaluateRule(move, rule, currentData, unit, team, events);
    return passed !== null && !passed ? [move.name || 'condition'] : [];
  }

  /** Cast costs `move` is short of (not Energy), by label. */
  _resourceBlockers(currentData: any, move: MechanicNode, team: any[]): string[] {
    const unit = currentData.unit;
    const unitStats = DataLoader.characterDB[unit];
    return WAITABLE_RESOURCE_KEYS
      .filter(key => {
        const req = resourceRequirement(move, key, v => this._resolveNumber(v, currentData, unit, team));
        return req > 0 && readResource(currentData, key, unit) < req;
      })
      .map(key => resourceLabel(key, unitStats));
  }

  /**
   * Watch for the unit's next input when it's gated (cooldown, resource) and its binding casts another
   * move until then: the player waits to see the gate open. Ungated, or nothing else on the binding:
   * pressed early it's ignored, so it can be mashed and needs no watch.
   */
  _watchGate(currentData: any, move: MechanicNode, team: any[]): GateWatch | null {
    const unit = currentData.unit;
    const row = nextCastRow(currentData);
    if (!row?.action || row.unit !== unit) return null;
    const target = this._getModifiedMoveData(row.action);
    const binding = resolveRowBinding(target, row, currentData);
    if (!target || !binding || continuesHold({ unit, ...binding }, currentData)) return null;

    const cd = ContextManager.cooldownRemaining(currentData, unit, target.name || '');
    const resources = this._resourceBlockers(currentData, target, team);
    if (cd <= 0 && resources.length === 0) return null;

    // Other moves the binding casts meanwhile; the default combo rule picks among them, so it passes.
    const key = bindingKey(binding);
    const stance = currentData.stance || CHARACTER_DEFAULTS.defaultStance;
    let altPriority = -Infinity;
    for (const [altKey, alt] of Object.entries(DataLoader.mechanicsDB) as Array<[string, MechanicNode]>) {
      if (altKey === row.action || alt.isPassive || !MechanicKey.belongsTo(altKey, unit)) continue;
      if (!bindingsOf(alt).some(b => bindingKey(b) === key)) continue;
      if (alt.stanceReq && alt.stanceReq !== 'Any' && alt.stanceReq !== stance) continue;
      if (ContextManager.cooldownRemaining(currentData, unit, alt.name || '') > 0 || this._resourceBlockers(currentData, alt, team).length > 0) continue;
      const rule = alt.triggerRule?.trim();
      if (rule && !this._evaluateRule(alt, rule, { ...currentData, action: altKey }, unit, team, rowStartEvents(altKey, alt, unit, unit))) continue;
      altPriority = Math.max(altPriority, this._resolvePriority(alt, currentData, unit, team));
    }
    if (altPriority === -Infinity) return null;

    return {
      row, move: target, fromRow: currentData, fromMove: move,
      cdReadyAt: currentData.timeStart + secondsToFrames(cd),
      resourceBlocked: resources.length > 0,
      altPriority, altBinding: key,
      label: `Reaction Time (${resources.length > 0 ? resources.join(' / ') : 'Alternate Move'} gate)`
    };
  }

  /**
   * Wait for `currentData` to react to its watched gate opening: the reaction time (plus the hold check
   * for a hold) after it opens, unless the other move would have been resisted until then.
   * `idleAt`: when the row was free to cast before its waits; `wCD`: its cooldown wait; `castAt`: after them.
   */
  _gateReaction(currentData: any, idleAt: number, wCD: number, castAt: number, team: any[]): { frames: number; label: string } {
    const gate = this._gate;
    if (!gate || gate.row !== currentData) return { frames: 0, label: '' };
    this._gate = null;
    // No hit opened it: still blocked, and reported as such.
    if (gate.resourceBlocked && gate.resourceAt === undefined) return { frames: 0, label: '' };
    const opensAt = Math.max(gate.resourceAt ?? 0, wCD > 0 ? idleAt + wCD : gate.cdReadyAt);

    // Opened mid-move: the other move only comes out early if it cuts that move before then.
    const from = gate.fromRow;
    if (opensAt < from.timeStart + from.duration) {
      const elapsed = opensAt - from.timeStart;
      const cuts = gate.altBinding !== bindingKey(from) && [0, ...sortedPrioritySteps(gate.fromMove).map(s => s.time)]
        .some(t => t < elapsed && gate.altPriority > this._priorityAt(gate.fromMove, t, from, from.unit, team));
      if (!cuts) return { frames: 0, label: '' };
    }
    currentData._reactGate = true;
    const hold = currentData.inputType === 'Hold' ? GAME_DEFAULTS.holdDetectTime : 0;
    return { frames: Math.max(0, opensAt + this._gateReactionFrames + hold - castAt), label: gate.label };
  }

  // A row whose move can't be cast yet waits for queued hits that make it castable -- a resource
  // they fill, or a condition they meet (Tune Break opening on a hit). Hits land one at a time in a
  // dry run that's then undone, so a row that queued hits can't unblock (in WAIT_HORIZON) doesn't
  // wait at all and keeps its error; one they can waits exactly as long, through the same steps.
  _computeCastWait(currentData: any, move: MechanicNode, team: any[], activeTeam: string[], activeRows: any[]): { waitFrames: number; label: string | null } {
    const none = { waitFrames: 0, label: null };
    if (!currentData.unit || this.damageQueue.length === 0) return none;
    const blockers = this._castBlockers(currentData, move, team);
    if (blockers.length === 0) return none;

    const steps: number[] = [];
    let waited = 0;
    let castable = false;
    const snapshot = this._dryRunSnapshot(currentData);
    this._dryRun = true;
    try {
      while (this.damageQueue.length > 0) {
        const step = Math.max(0, this.damageQueue[0].executeAt - this.currentGlobalRealTime);
        if (waited + step > WAIT_HORIZON) break;
        this._decayState(currentData, toFrames(step), toFrames(step), activeTeam, activeRows, team);
        steps.push(step);
        waited += step;
        if (this._castBlockers(currentData, move, team).length === 0) { castable = true; break; }
      }
    } finally {
      this._dryRun = false;
      this._restoreDryRun(currentData, snapshot);
    }
    if (!castable) return none;

    steps.forEach(step => this._decayState(currentData, toFrames(step), toFrames(step), activeTeam, activeRows, team));
    return { waitFrames: waited, label: `Waiting for ${blockers.join(' / ')}` };
  }

  // What landing queued hits can change, for _computeCastWait to undo: the row (minus its links),
  // the queue (each hit copied -- its multiplier resolves in place), the clocks and the run's buff bookkeeping.
  // The dry run skips what's kept on other rows (Generated credit, hit history) and the Timeline log.
  _dryRunSnapshot(currentData: any) {
    const row = { ...currentData };
    for (const key of ROW_LINK_KEYS) delete row[key];
    return {
      row: structuredClone(row),
      queue: this.damageQueue.map(hit => ({ ...hit })),
      realTime: this.currentGlobalRealTime,
      gameTime: this.currentGlobalGameTime,
      buffRanOutAt: new Map(this._buffRanOutAt),
      refreshedBuffs: new Set(this._refreshedBuffs),
      lastSwapOutTime: { ...this.lastSwapOutTime }
    };
  }

  _restoreDryRun(currentData: any, snapshot: ReturnType<TimelineEngineClass['_dryRunSnapshot']>): void {
    for (const key of Object.keys(currentData)) if (!ROW_LINK_KEYS.includes(key)) delete currentData[key];
    Object.assign(currentData, snapshot.row);
    this.damageQueue = snapshot.queue;
    this.currentGlobalRealTime = snapshot.realTime;
    this.currentGlobalGameTime = snapshot.gameTime;
    this._buffRanOutAt = snapshot.buffRanOutAt;
    this._refreshedBuffs = snapshot.refreshedBuffs;
    this.lastSwapOutTime = snapshot.lastSwapOutTime;
  }

  // `beforeHit` receives each hit's real-time offset into the window; the window's freeze is
  // `freezeFrames` long from `freezeStart`.
  _processQueuedHits(currentData: any, realTimePassed: Frames, activeTeam: string[], activeRows: any[], team: any[], beforeHit?: (elapsedReal: number) => void, freezeFrames = 0, freezeStart = 0): void {
    const realWindowEnd = this.currentGlobalRealTime + realTimePassed;
    while (this.damageQueue.length > 0) {
      const nextHit = this.damageQueue[0];
      if (nextHit.executeAt > realWindowEnd) break;

      this.damageQueue.shift();
      beforeHit?.(Math.max(0, nextHit.executeAt - this.currentGlobalRealTime));
      if (nextHit.hitIndex >= hitLimit(nextHit)) continue;
      // What @Hit reads in hit conditions and OnHit/AfterHit rules: whether the caster is on field (the previous
      // row's unit until this row casts), whether the hit lands in this window's freeze, and whether its move
      // has been cast again since (a newer cast still has hits queued).
      // A hit on the swap frame is still on field: a swap between frames can put it just past.
      const landsAfter = nextHit.executeAt - this.currentGlobalRealTime;
      const onFieldUnits = [this._preCastOnField ?? (currentData.onFieldUnit || currentData.unit), ...(Math.abs(landsAfter) < 1 ? [currentData.prevRow?.unit] : [])];
      const hitInfo = {
        onField: onFieldUnits.includes(nextHit.origin.caster),
        inFreeze: landsAfter >= freezeStart && landsAfter < freezeStart + freezeFrames,
        latestCast: !this.damageQueue.some(hit => hit.origin.ref === nextHit.origin.ref && hit.origin.caster === nextHit.origin.caster
          && hit.castAt > nextHit.castAt && hit.castAt <= nextHit.executeAt)
      };
      // Failed hitCondition: the hit doesn't happen.
      if (!this._hitConditionPasses(nextHit, hitInfo, currentData, team)) continue;

      // Another row's hit: its resources count toward that row's Generated, not this one's.
      const creditRow = !this._dryRun && nextHit.originRow !== currentData && nextHit.originRow?.unit ? nextHit.originRow : null;
      const poolsBefore = creditRow && this._readPools(currentData, currentData.unit, creditRow.unit);

      // Multiplier resolved per hit, as it lands.
      const rawMult = nextHit.hitMult;
      if (typeof rawMult === 'string' && (rawMult.startsWith('MATH(') || isDslExpr(rawMult))) {
        nextHit.hitMult = this._resolveDynamicMath(rawMult, hitState(currentData, nextHit.originRow), nextHit.origin.caster, team);
      }

      const hitRes = nextHit.originMoveData.hitResources;
      if (hitRes) {
        for (const resKey in hitRes) {
          const resArray = hitRes[resKey];
          const amount = (Array.isArray(resArray) && resArray.length > nextHit.hitIndex) ? resArray[nextHit.hitIndex] : 0;
          if (amount !== 0) {
            const targetSelector = resKey === 'energy' ? '@Team' : '@Self';
            this._processEffect({ type: 'resource', name: resKey, value: amount, target: targetSelector, provider: nextHit.origin.caster, rateScaled: true, moveTags: nextHit.hitModifiers }, currentData, nextHit.origin.caster, activeTeam, activeRows, currentData.arrayIndex, team);
          }
        }
      }

      currentData.activeProcSource = nextHit.originActionId;
      currentData._hit = hitInfo;
      this._fire('OnHit', nextHit.hitModifiers, currentData, nextHit.origin.caster, activeTeam, activeRows, team, nextHit.executeAt);
      delete currentData._hit;
      delete currentData.activeProcSource;

      if (creditRow && poolsBefore) {
        const poolsAfter = this._readPools(currentData, currentData.unit, creditRow.unit);
        this._deltaMeasures.forEach((measure, i) => {
          this._creditDelta(currentData, measure, poolsBefore.windowUnit[i] - poolsAfter.windowUnit[i]);
          this._creditDelta(creditRow, measure, poolsAfter.originUnit[i] - poolsBefore.originUnit[i]);
        });
      }

      // Hit history entry for the DMG cell and Results.
      if (this._run.hitLog && !this._dryRun) {
        const hitName = nextHit.originMoveData.name + (nextHit.totalHits > 1 ? ` (Hit ${nextHit.hitIndex + 1})` : '');
        if (!nextHit.originRow._pendingHits) nextHit.originRow._pendingHits = [];

        // Game time at landing; late hits (Simultaneous rows) are dated back, less any freeze since.
        const lateBy = Math.max(0, this.currentGlobalRealTime - nextHit.executeAt);
        const frozen = frozenFramesWithin(lateBy, this._lastFreeze.start - nextHit.executeAt, this._lastFreeze.frames);
        const hitGameTime = this.currentGlobalGameTime - (lateBy - frozen);
        nextHit.originRow._pendingHits.push({
          config: {
            hitMult: nextHit.hitMult, provider: nextHit.origin.caster, dmgTypes: nextHit.originMoveData.dmgTypes,
            castTypes: nextHit.originMoveData.castTypes, scalar: nextHit.originMoveData.scalar,
            title: nextHit.isProc ? `[Proc] ${hitName}` : (nextHit.totalHits > 1 ? `Hit ${nextHit.hitIndex + 1}` : 'Active Hit'),
            isOpen: false,
            actionId: nextHit.originActionId,
            moveName: nextHit.originMoveData.name,
            moveRef: nextHit.origin.ref,
            ...(nextHit.originMoveData.variantOf && { variantOf: nextHit.originMoveData.variantOf }),
            gameTime: hitGameTime,
            hitIndex: nextHit.hitIndex,
            ...(readsSelfStats(rawMult) && { statScaledMult: rawMult })
          },
          context: plainCopy(currentData, [...ROW_LINK_KEYS, '_pendingHits'])
        });
      }

      currentData._hit = hitInfo;
      this._fire('AfterHit', nextHit.hitModifiers, currentData, nextHit.origin.caster, activeTeam, activeRows, team, nextHit.executeAt, { hitIndex: nextHit.hitIndex + 1, totalHits: nextHit.totalHits });
      delete currentData._hit;

      // The hit that fills the gated next move's cost opens its gate.
      const gate = this._gate;
      if (gate?.resourceBlocked && gate.resourceAt === undefined && !this._dryRun && currentData.unit === gate.row.unit
        && this._resourceBlockers(currentData, gate.move, team).length === 0) {
        gate.resourceAt = nextHit.executeAt;
      }
    }
  }

  // Time-scale multiplier for a buff or cooldown.
  _timeScaleFor(currentData: any): (timerId: string) => number {
    return (timerId: string) => {
      let mult = 1.0;
      for (const key in currentData.timeScales) {
        const ts = currentData.timeScales[key];
        if (!ts.name || ts.name === 'ALL' || ts.name === timerId) {
          const valStr = String(ts.value || '0');
          let percentVal = parseFloat(valStr);
          if (valStr.includes('%')) percentVal /= 100;
          if (percentVal > -1) mult *= (1 / (1 + percentVal));
        }
      }
      return Math.max(0, mult);
    };
  }

  // Frame `introRow`'s move lets startsOnIntro buffs begin; 0 when it isn't an Intro.
  _outroBuffStart(introRow: any, currentData: any, team: any[]): Frames {
    const intro = introRow?.action ? this._getModifiedMoveData(introRow.action) : null;
    if (!intro?.castTypes?.includes('Intro')) return toFrames(0);
    return this._resolveFrames(intro.outroBuffStart, currentData, introRow.unit, team, toFrames(0));
  }

  // Held Outro buffs whose start has come; time past it is already spent.
  _startHeldBuffs(currentData: any, seconds: number, activeTeam: string[], activeRows: any[], team: any[]): void {
    if (!currentData.heldBuffs?.length) return;
    currentData.heldBuffs.forEach((held: any) => { held.startsIn -= seconds; });
    const due = currentData.heldBuffs.filter((held: any) => held.startsIn <= 0.001);
    currentData.heldBuffs = currentData.heldBuffs.filter((held: any) => held.startsIn > 0.001);
    due.forEach(({ effect, unit, startsIn }: any) => {
      if (effect.duration !== undefined) effect.duration = Number(effect.duration) + Math.min(0, startsIn);
      this._processEffect(effect, currentData, unit, activeTeam, activeRows, currentData.arrayIndex, team);
    });
  }

  _processGameTimeDecay(currentData: any, gameTimePassed: Frames, activeTeam: string[], activeRows: any[], team: any[]): void {
    // Cooldowns and buff lifetimes are in seconds.
    const decaySeconds = framesToSeconds(gameTimePassed);
    const getTimeScale = this._timeScaleFor(currentData);

    const expiringBuffs: Effect[] = [];
    for (const key in currentData.activeBuffs) {
      const buff = currentData.activeBuffs[key];
      const buffSpeed = getTimeScale(buff.name || '');
      const actualDecay = decaySeconds * buffSpeed;
      if (!buff.isPaused) {
        if (buff.stackBehavior === 'separate' && buff.durations) {
          buff.durations = buff.durations.map((d: number) => d - actualDecay).filter((d: number) => d > 0.001);
          if (buff.stacks !== buff.durations.length) markBuffsChanged(currentData);
          buff.stacks = buff.durations.length;
        } else {
          if (buff.duration !== undefined) {
            buff.duration -= actualDecay;
            if (buff.duration <= 0.001 && (buff.stacks || 0) > 0) {
              expiringBuffs.push(buff);
              const overshoot = actualDecay > 0 ? Math.max(0, -buff.duration) / buffSpeed : 0;
              this._buffRanOutAt.set(key, this.currentGlobalGameTime - secondsToFrames(overshoot));
            }
          }
        }
      }
    }

    expiringBuffs.forEach(buff => {
      this._fire('OnBuffExpire', eventModifier(buff.name), currentData, buff.provider || currentData.unit, activeTeam, activeRows, team);
    });

    if (expiringBuffs.length > 0) markBuffsChanged(currentData);
    expiringBuffs.forEach(buff => {
      if (buff.expireBehavior === 'drop_one') {
        buff.stacks = (buff.stacks || 1) - 1;
        if (buff.stacks > 0) buff.duration = buff.maxDuration;
      } else if (buff.expireBehavior === 'drop_half') {
        buff.stacks = Math.floor((buff.stacks || 1) / 2);
        if (buff.stacks > 0) buff.duration = buff.maxDuration;
      } else if (buff.expireBehavior === 'keep') {
        buff.duration = buff.maxDuration;
      } else {
        buff.stacks = 0;
      }
    });

    for (const key in currentData.activeBuffs) {
      const buff = currentData.activeBuffs[key];
      if ((buff.stacks || 0) <= 0 || (buff.stackBehavior !== 'separate' && (buff.duration ?? 0) <= 0.001)) {
        if (buff.linkedTracker && currentData.trackers) currentData.trackers[buff.linkedTracker] = 0;
        delete currentData.activeBuffs[key];
        markBuffsChanged(currentData);
      }
    }

    this._startHeldBuffs(currentData, decaySeconds, activeTeam, activeRows, team);

    for (const key in currentData.timeScales) {
      if (currentData.timeScales[key].duration !== undefined) {
        currentData.timeScales[key].duration -= decaySeconds;
        if (currentData.timeScales[key].duration <= 0.001) delete currentData.timeScales[key];
      }
    }

    for (const key in currentData.cooldowns) {
      currentData.cooldowns[key] -= (decaySeconds * getTimeScale(key));
      if (currentData.cooldowns[key] <= 0.001) delete currentData.cooldowns[key];
    }

    // One timer per in-flight charge; each frees its charge when done.
    for (const key in currentData.chargeCooldowns) {
      const pending = currentData.chargeCooldowns[key];
      const scale = getTimeScale(key);
      for (let i = pending.length - 1; i >= 0; i--) {
        pending[i] -= decaySeconds * scale;
        if (pending[i] <= 0.001) pending.splice(i, 1);
      }
      if (pending.length === 0) delete currentData.chargeCooldowns[key];
    }

    // OnTick intervals are in seconds.
    this._fire('OnTick', new Set(), currentData, currentData.unit, activeTeam, activeRows, team, this.currentGlobalRealTime, { gameTimePassed: decaySeconds, getTimeScale });
  }

  // Queues a move's hits at `baseTime` + offsets. DSL mults resolve on landing.
  _scheduleHits(currentData: any, moveData: MechanicNode, origin: MoveOrigin, rawMults: any[], baseTime: number, offsets: number[], isProc: boolean, hitModifiers: Set<string>): void {
    const hitCount = rawMults.length;
    for (let i = 0; i < hitCount; i++) {
      const hitTime = baseTime + (offsets[i] ?? offsets[offsets.length - 1] ?? 0);
      this.damageQueue.push({
        originRow: currentData,
        originActionId: isProc ? moveData.name : currentData.action,
        originMoveData: moveData,
        hitIndex: i,
        totalHits: hitCount,
        hitMult: rawMults[i],
        origin,
        hitModifiers: hitModifiers,
        executeAt: roundFrames(hitTime),
        castAt: roundFrames(baseTime),
        isProc: isProc
      });
    }
  }

  _queueProccedMechanic(currentData: any, proc: any, executeAt: number, team: any[]): void {
    const mData = proc.mechanicData;
    const rawProcMults = Array.isArray(mData.hitMults) ? mData.hitMults : [];
    const origin = MechanicKey.origin(mData.mechanicKey, proc.provider, mData.name);
    // Lets OnHit[...] target this proc by name.
    const procModifiers = modifierSet([...(mData.dmgTypes || []), ...(mData.castTypes || []), ...moveRefs(mData.mechanicKey, mData.name, origin.ref, mData.variantOf)]);
    if (rawProcMults.length > 0) {
      // Optional damageTimeframe, offset from executeAt.
      const tfStart = this._resolveFrames(mData.damageTimeframe?.start, currentData, proc.provider, team, toFrames(0));
      const tfEnd = this._resolveFrames(mData.damageTimeframe?.end, currentData, proc.provider, team, tfStart);
      const offsets = hitFrameOffsets(rawProcMults.length, tfStart, tfEnd, this._hitFrameOverrides(mData, currentData, proc.provider, team));
      this._scheduleHits(currentData, mData, origin, rawProcMults, executeAt, offsets, true, procModifiers);
    }
    this.damageQueue.sort((a, b) => a.executeAt - b.executeAt);
  }

  // Emits an event and runs its listeners' effects. `modifiers` match `Event[...]` brackets.
  _fire(
    eventType: string, modifiers: Set<string>, currentData: any, provider: string, activeTeam: string[], activeRows: any[], team: any[],
    executeAt: number = this.currentGlobalRealTime, extraPayload: any = null
  ): void {
    this._nested(`${eventType}[${[...modifiers].join(', ')}]`, currentData, () => {
      const effects = EventManager.emit(eventType, modifiers, currentData, provider, team, extraPayload);
      this._executeEffectsStream(effects, currentData, activeTeam, activeRows, executeAt, provider, team);
    });
  }

  // Emits several events, gathering all effects before running any. `eventSource`: the tracker effect's source,
  // for listener effects whose source is MECHANICS_NOTATION.EVENT_SOURCE.
  _fireTrackerEvents(events: string[], trackerName: string, currentData: any, unitName: string, activeTeam: string[], activeRows: any[], team: any[], eventSource?: string): void {
    this._nested(`${events.join(' + ')}[${trackerName}]`, currentData, () => {
      const effects = events.flatMap(event => EventManager.emit(event, eventModifier(trackerName), currentData, unitName, team))
        .map(eff => (eventSource && eff.source === MECHANICS_NOTATION.EVENT_SOURCE ? { ...eff, source: eventSource } : eff));
      this._executeEffectsStream(effects, currentData, activeTeam, activeRows, this.currentGlobalRealTime, unitName, team);
    });
  }

  // Runs an event one level deeper; past MAX_EVENT_DEPTH it's dropped with a warning.
  _nested(label: string, currentData: any, run: () => void): void {
    if (this._eventChain.length >= MAX_EVENT_DEPTH) {
      const chain = [...this._eventChain.slice(-4), label].join(' → ');
      const msg = `Event loop stopped (... ${chain}) -- a rule's effects keep re-triggering events.`;
      if (Array.isArray(currentData.warningMsgs) && !currentData.warningMsgs.includes(msg)) currentData.warningMsgs.push(msg);
      return;
    }
    this._eventChain.push(label);
    try {
      run();
    } finally {
      this._eventChain.pop();
    }
  }

  _hitConditionPasses(hit: QueuedHit, hitInfo: { onField: boolean; inFreeze: boolean; latestCast: boolean }, currentData: any, team: any[]): boolean {
    const rule = hit.originMoveData.hitCondition;
    if (!rule || !rule.trim()) return true;
    let holder = this._hitConditions.get(hit.originMoveData);
    if (!holder) this._hitConditions.set(hit.originMoveData, holder = {});
    const onHit: RuleEvent[] = [{ type: 'OnHit', modifiers: hit.hitModifiers, unit: hit.origin.caster }];
    return this._evaluateRule(holder, rule, { ...hitState(currentData, hit.originRow), _hit: hitInfo }, hit.origin.caster, team, onHit) ?? true;
  }

  // The move's stance changes whose condition holds as it starts.
  _stanceChanges(currentData: any, move: MechanicNode, team: any[]): TimedStance[] {
    return sortedStanceChanges(move, change =>
      !change.triggerRule?.trim() || !!this._evaluateRule(change, change.triggerRule, currentData, currentData.unit, team));
  }

  // Evaluates a trigger rule, compiling and caching it on `holder`. null if no usable rule.
  // `events`: what's happening as the rule is checked; its event part must match one.
  _evaluateRule(holder: { _compiledRule?: any }, rule: string, currentData: any, unit: string, team: any[], events?: RuleEvent[]): any {
    if (!holder._compiledRule || typeof holder._compiledRule.evaluate !== 'function') {
      holder._compiledRule = DSLParser.compile(rule);
    }
    if (!holder._compiledRule || typeof holder._compiledRule.evaluate !== 'function') return null;
    if (events && !ruleEventsMatch(holder._compiledRule, events, unit)) return false;
    return holder._compiledRule.evaluate(ContextManager.buildContext(currentData, unit, team), unit);
  }

  // Seconds the row's cast rule waits on cooldowns (ruleCooldownWait); 0 when it doesn't.
  _ruleCooldownRemaining(currentData: any, move: MechanicNode, prevUnit: string | undefined, team: any[]): number {
    const rule = castRule(move);
    if (!rule || move.isPassive || !/Cooldown\(/i.test(rule)) return 0;
    const unit = currentData.unit;
    const events = rowStartEvents(currentData.action, move, unit, prevUnit);
    if (this._evaluateRule(move, rule, currentData, unit, team, events) !== false) return 0;
    if (!ruleEventsMatch((move as any)._compiledRule, events, unit)) return 0;
    return ruleCooldownWait(rule, ContextManager.buildContext(currentData, unit, team), unit) ?? 0;
  }

  // What a failed cast rule is missing, for its warning; empty when no single part explains it.
  _ruleFailure(holder: { _compiledRule?: any }, rule: string, currentData: any, team: any[], events: RuleEvent[]): string {
    const unit = currentData.unit;
    if (holder._compiledRule && !ruleEventsMatch(holder._compiledRule, events, unit)) return 'trigger didn\'t fire';
    const ctx: any = ContextManager.buildContext(currentData, unit, team);
    const prev = ctx.self?.prevAction ? MechanicKey.parse(ctx.self.prevAction).name : 'nothing';
    return DSLParser.failingParts(rule, ctx, unit).map(part => missingPart(part, prev)).join('; ');
  }

  // Hold cursor physics and target window (0/0 for clamp).
  _resolveHoldCursor(config: HoldConfig, currentData: any, team: any[]): { config: HoldConfig; mode: string; speed: number; maxVal: number; center: number; size: number } {
    const defaults = MECHANICS_NOTATION.HOLD_DEFAULTS;
    const mode: string = config.cursorMode || defaults.CURSOR_MODE;
    const speed = config.cursorSpeed ?? defaults.CURSOR_SPEED;
    const maxVal = this._getHoldMaxCap(currentData.unit, config);
    let center = 0;
    let size = 0;
    if (mode !== 'clamp') {
      const centerExpr = config.windowCenter ?? defaults.WINDOW_CENTER;
      const sizeExpr = config.windowSize ?? defaults.WINDOW_SIZE;
      center = parseFloat(String(this._resolveDynamicMath(centerExpr, currentData, currentData.unit, team)));
      size = parseFloat(String(this._resolveDynamicMath(sizeExpr, currentData, currentData.unit, team)));
    }
    return { config, mode, speed, maxVal, center, size };
  }

  _executeEffectsStream(effectsArray: Effect[], currentData: any, activeTeam: string[], activeRows: any[], executeAt: number, defaultProvider: string, team: any[]): void {
    if (!effectsArray || effectsArray.length === 0) return;
    effectsArray.forEach((eff: any) => { if (eff.type === 'procced_mechanic') this._queueProccedMechanic(currentData, eff, executeAt, team); });
    effectsArray.forEach(eff => { if (eff.type !== 'procced_mechanic') this._processEffect(eff, currentData, eff.provider || defaultProvider, activeTeam, activeRows, currentData.arrayIndex, team); });
  }

  // Every measured value (_deltaMeasures) for two units (the enemy's, for Tune).
  _readPools(state: any, windowUnit: string, originUnit: string): { windowUnit: number[]; originUnit: number[] } {
    return {
      windowUnit: this._deltaMeasures.map(m => m.read(state, windowUnit)),
      originUnit: this._deltaMeasures.map(m => m.read(state, originUnit))
    };
  }

  // Adds to a row's delta tracker, even after its window has closed; past its "after" gauges, also to `late`.
  _creditDelta(row: any, measure: { delta: string; late?: string }, amount: number): void {
    if (!amount) return;
    let credits = this._deltaCredits.get(row);
    if (!credits) this._deltaCredits.set(row, credits = { adj: {}, done: false });
    if (!credits.done) {
      credits.adj[measure.delta] = (credits.adj[measure.delta] || 0) + amount;
      return;
    }
    row.trackers[measure.delta] = (row.trackers[measure.delta] || 0) + amount;
    if (measure.late && row._gaugesSettled) row.trackers[measure.late] = (row.trackers[measure.late] || 0) + amount;
  }

  // Logs Energy gains/spends per row for the required-ER analysis.
  // Move Energy reaches its caster in full, even off field, and teammates in part.
  _gainEnergy(currentData: any, unit: string, amount: number, team: any[], moveCaster?: string): void {
    if (!moveCaster) {
      (currentData.energyLog ??= []).push({ unit, flatGain: amount });
      addResource(currentData, 'energy', unit, amount, resourceCap(unit, 'energy'));
      return;
    }
    const base = unit === moveCaster ? amount : amount * SIM_CONSTANTS.TEAMMATE_ENERGY_SHARE;
    const erPct = energyRegenPct(currentData, unit, team);
    (currentData.energyLog ??= []).push({ unit, gain: base, erPct });
    addResource(currentData, 'energy', unit, base * (erPct / 100), resourceCap(unit, 'energy'));
  }

  // Non-Energy resource change; scaled gains use the unit's buildup rate (scoped ones by `moveTags`).
  _changeResource(currentData: any, key: string, unit: string, amount: number, team: any[], scaled: boolean, moveTags?: Set<string>): void {
    const value = scaled && amount > 0 ? amount * buildupRateMult(currentData, unit, key, team, moveTags) : amount;
    addResource(currentData, key, unit, value, resourceCap(unit, key));
  }

  // Resource change for one unit. `moveCaster`: set for a move's own resources (rates apply); effects are flat.
  _applyUnitResource(currentData: any, key: string, unit: string, amount: number, team: any[], moveCaster?: string, moveTags?: Set<string>): void {
    if (key !== 'energy') return this._changeResource(currentData, key, unit, amount, team, !!moveCaster, moveTags);
    if (amount > 0) return this._gainEnergy(currentData, unit, amount, team, moveCaster);
    if (amount < 0) (currentData.energyLog ??= []).push({ unit, spend: -amount });
    addResource(currentData, key, unit, amount, resourceCap(unit, key));
  }

  _applyCastResources(currentData: any, moveData: MechanicNode, activeTeam: string[], team: any[], moveTags: Set<string>): void {
    for (const key in moveData.castResources || {}) {
      const amount = this._resolveNumber(moveData.castResources![key], currentData, currentData.unit, team);
      if (!amount) continue;
      // Move Energy goes to the whole team; spends are the caster's.
      const units = key === 'energy' && amount > 0 ? activeTeam : [currentData.unit];
      units.forEach(unit => this._applyUnitResource(currentData, key, unit, amount, team, currentData.unit, moveTags));
    }
  }

  // Starts a move's cooldown and its shareCooldownWith partner's (one hop, partner's own values).
  _startCooldown(currentData: any, unitName: string, moveData: MechanicNode): void {
    this._startCooldownRaw(currentData, unitName, moveData);
    if (moveData.shareCooldownWith && moveData.shareCooldownWith !== moveData.name) {
      const partner = DataLoader.mechanicsDB[MechanicKey.build(unitName, moveData.shareCooldownWith)];
      if (partner) this._startCooldownRaw(currentData, unitName, partner);
    }
  }

  _dropUntilSwapBuffs(currentData: any, unit: string, into: string): void {
    for (const key in currentData.activeBuffs) {
      const buff = currentData.activeBuffs[key];
      if (!buff?.removeOnSwap || !key.startsWith(`${unit}_`)) continue;
      (currentData[into] ??= []).push(buff);
      delete currentData.activeBuffs[key];
      markBuffsChanged(currentData);
    }
  }

  _startCooldownRaw(currentData: any, unitName: string, moveData: MechanicNode): void {
    const cdVal = parseFloat(String(moveData.cooldown));
    if (!(cdVal > 0)) return;
    const maxCharges = Math.max(1, parseInt(String(moveData.maxCharges ?? 1), 10) || 1);
    const key = scopedKey(unitName, moveData.name);
    this._cooldownOwners.set(key, { unit: unitName, name: moveData.name || '' });
    if (maxCharges > 1) ((currentData.chargeCooldowns ??= {})[key] ??= []).push(cdVal);
    else (currentData.cooldowns ??= {})[key] = cdVal;
  }

  _gatherInstantEffects(currentData: any, moveData: MechanicNode, prevData: any, castModifiers: Set<string>, team: any[]): Effect[] {
    const sourceOwner = MechanicKey.origin(currentData.action, currentData.unit, moveData.name).owner;
    const effects: Effect[] = (moveData.effects || []).map(eff => ({ ...eff, sourceOwner: eff.sourceOwner ?? sourceOwner }));
    effects.push(...EventManager.emit('OnCast', castModifiers, currentData, currentData.unit, team));
    if (prevData?.unit && prevData.unit !== currentData.unit) {
      effects.push(...EventManager.emit('OnSwapOut', new Set(), currentData, prevData.unit, team));
      (currentData._swapRemovedBuffs || []).forEach((buff: any) => {
        effects.push(...EventManager.emit('OnBuffRemove', eventModifier(buff.name), currentData, buff.provider || prevData.unit, team));
      });
      effects.push(...EventManager.emit('OnSwapIn', new Set(), currentData, currentData.unit, team));
      effects.push(...EventManager.emit('OnUnitChange', new Set(), currentData, currentData.unit, team));
    }
    delete currentData._swapRemovedBuffs;
    return effects;
  }

  _evaluateMechanics(currentData: any, activeTeam: string[], activeRows: any[], currentIndex: number, team: any[], dbMove: MechanicNode): void {
    const unitName = currentData.unit;
    const moveData = dbMove;
    const prevData = currentIndex > 0 ? activeRows[currentIndex - 1] : this._startData(activeRows, team);
    const startValues = this._deltaMeasures.map(m => m.read(currentData, unitName));
    // Hits landing during the wait aren't in the window measured below.
    const credits = { adj: {} as Record<string, number>, done: false };
    this._deltaCredits.set(currentData, credits);

    // Motion stop delays other units' pending hits from its start on.
    const motionStop = currentData.motionStop || 0;
    if (motionStop > 0) {
      const pauseAt = this.currentGlobalRealTime + (currentData.motionStopStart || 0);
      this.damageQueue.forEach(queuedHit => {
        if (queuedHit.origin.caster !== unitName && queuedHit.executeAt >= pauseAt) queuedHit.executeAt += motionStop;
      });
      this.damageQueue.sort((a, b) => a.executeAt - b.executeAt);
    }

    const origin = MechanicKey.origin(currentData.action, unitName, moveData.name);

    // Name/pointer let OnHit[...] target this specific move.
    const hitModifiers = modifierSet([...(moveData.dmgTypes || []), ...moveRefs(currentData.action, moveData.name || '', origin.ref, moveData.variantOf)]);
    const castModifiers = castModifiersOf(currentData.action, moveData, unitName);

    // OnCast/swap rules see the pre-cast state; their effects run after costs.
    const instantEffects = this._gatherInstantEffects(currentData, moveData, prevData, castModifiers, team);

    if (moveData.cooldown || moveData.shareCooldownWith) {
      this._startCooldown(currentData, unitName, moveData);
      this._logTimeline(currentData);
    }
    this._applyCastResources(currentData, moveData, activeTeam, team, hitModifiers);

    const rawHitMults = Array.isArray(moveData.hitMults) ? moveData.hitMults : [];
    if (rawHitMults.length > 0) {
      const tfStart = currentData.damageTimeframe?.start || 0;
      const tfEnd = currentData.damageTimeframe?.end || currentData.baseDuration;
      const offsets = hitFrameOffsets(rawHitMults.length, tfStart, tfEnd, currentData.hitFrameOverrides);
      this._scheduleHits(currentData, moveData, origin, rawHitMults, currentData.timeStart, offsets, false, hitModifiers);
    }

    this._executeEffectsStream(instantEffects, currentData, activeTeam, activeRows, currentData.timeStart, unitName, team);
    if (moveData.castTypes?.includes('Outro')) this._dropUntilSwapBuffs(currentData, unitName, '_outroRemovedBuffs');
    this.damageQueue.sort((a, b) => a.executeAt - b.executeAt);

    // Hold trackers are cleared by the Release's own effects, not here.

    // Simultaneous rows don't advance the clock.
    const isSimultaneous = currentData.timing === 'Simultaneous';
    // Simultaneous rows aren't the press before the next input.
    if (!isSimultaneous && !moveData.simultaneous) this._gate = this._watchGate(currentData, moveData, team);
    this._decayState(
      currentData,
      isSimultaneous ? toFrames(0) : toFrames(Math.max(0, currentData.duration || 0)),
      isSimultaneous ? toFrames(0) : toFrames(Math.max(0, currentData.gameTimePassed || 0)),
      activeTeam,
      activeRows,
      team,
      toFrames(currentData.freezeStart || 0)
    );

    if (!currentData.trackers) currentData.trackers = {};
    this._deltaMeasures.forEach((measure, i) => {
      const windowChange = measure.read(currentData, unitName) - startValues[i];
      currentData.trackers[measure.delta] = windowChange + (credits.adj[measure.delta] || 0);
    });
    credits.done = true;
  }

  _runValidation(currentData: any, prevData: any, team: any[], dbMove: MechanicNode): void {
    const errors: string[] = [];
    const warnings: string[] = [];
    currentData.errorMsgs = errors;
    currentData.warningMsgs = warnings;
    const moveData = dbMove;
    const moveName = moveData.name || currentData.action;

    // Energy shortfall is a warning; other resources are errors.
    const buildEnergyShortfallMsg = (myVal: number, req: number) => {
      const base = `${currentData.unit} has ${myVal.toFixed(1)} out of the required ${req} Resonance Energy`;
      if (myVal <= 0) return `${base}.`;
      // ER% needed to close the gap.
      const erTotal = energyRegenPct(currentData, currentData.unit, team);
      const extraErNeeded = erTotal * ((req - myVal) / myVal);
      return `${base} (Needs ${extraErNeeded.toFixed(0)}% ER on top of the current ${erTotal.toFixed(0)}% ER).`;
    };

    const validateRes = (key: string, myVal: number, label: string) => {
      const req = resourceRequirement(moveData, key, v => this._resolveNumber(v, currentData, currentData.unit, team));
      if (req > 0 && myVal < req) {
        if (key === 'energy') warnings.push(buildEnergyShortfallMsg(myVal, req));
        else errors.push(`Not enough ${label} (Needs ${req}).`);
      }
    };

    for (const key of RESOURCE_KEYS) {
      validateRes(key, readResource(currentData, key, currentData.unit), resourceLabel(key, DataLoader.characterDB[currentData.unit]));
    }

    // Cooldown wait warning, independent of resource warnings.
    const cooldownWarning = this._cooldownWaitWarning(currentData, moveName);
    if (cooldownWarning) warnings.push(cooldownWarning);

    // Hold cursor can't reach its target within holdLookaheadMax.
    if (currentData._holdUnreachable) {
      errors.push(`${moveName} never reaches its ${currentData._holdUnreachable} within ${GAME_DEFAULTS.holdLookaheadMax}f -- check the hold's speed/config.`);
    }

    const ownRule = castRule(moveData);
    if (ownRule && !moveData.isPassive) {
      const ownEvents = rowStartEvents(currentData.action, moveData, currentData.unit, prevData.unit);
      const passed = this._evaluateRule(moveData, ownRule, currentData, currentData.unit, team, ownEvents);
      // Only when nothing more specific explains the failure.
      if (passed !== null && !passed && errors.length === 0 && warnings.length === 0) {
        const why = this._ruleFailure(moveData, ownRule, currentData, team, ownEvents);
        warnings.push(why === TUNE_PROMPT_MISSING ? `${why}.` : `Combo requirement not met${why ? `: ${why}` : ''}.`);
      }
    }

    if (currentData.timing === 'Simultaneous' && !moveData.simultaneous && !moveData.allowSimultaneous) {
      warnings.push(`${moveName} can't be cast simultaneously.`);
    }

    if (moveData.stanceReq && moveData.stanceReq !== 'Any') {
      const actualStance = currentData.entryStance || 'Grounded';
      if (actualStance !== moveData.stanceReq) {
        warnings.push(`Stance mismatch: Requires ${moveData.stanceReq}, but character is ${actualStance}.`);
      }
    }

    const prevWasOutro = !!prevData.castTypes?.includes('Outro');
    const currIsOutro = !!currentData.castTypes?.includes('Outro');
    if (prevWasOutro && currentData.unit === prevData.unit) {
      errors.push('The next move after an outro must be on a different unit.');
    }
    // Rows cast alongside it don't count.
    if (isSwapTiming(prevData.timing) && !currIsOutro && !isCastAlongside(currentData) && currentData.unit === prevData.unit) {
      errors.push('The next move after a swap timing must be an Outro or different unit.');
    }
    const isIntro = !!currentData.castTypes?.includes('Intro');
    if (prevData.unit && currentData.unit !== prevData.unit) {
      if (prevWasOutro) {
        if (!isIntro) errors.push('Must use an Intro skill immediately after an Outro.');
      } else if (isIntro) {
        errors.push('Intro skills can only be used immediately after an Outro.');
      }
    }

    // The swap-in is the unit's first non-simultaneous move: simultaneous ones (echoes) cast alongside it.
    const swapFrom = prevCastRow(currentData);
    if (swapFrom?.unit && isSwapIn(currentData) && !isCastAlongside(currentData) && !swapFrom.castTypes?.includes('Outro') && !isIntro) {
      const myCombo = swapFrom.unitCombos?.[currentData.unit];
      const isSwapback = myCombo && currentData.gameTimeStart <= myCombo.expiration;
      if (!isSwapback) {
        // .provider is only set for third-party sources (echoes).
        const expectedSwapIns: string[] = [];
        const fitsStance = (m: MechanicNode) => !m.stanceReq || m.stanceReq === 'Any' || m.stanceReq === (currentData.entryStance || 'Grounded');
        (DataLoader.mechanicsIndex[currentData.unit] || []).forEach(key => {
          const m = DataLoader.mechanicsDB[key];
          if (!m || !m.isSwapInDefault || !fitsStance(m)) return;
          const rule = castRule(m);
          const isValid = rule && !m.isPassive
            ? this._evaluateRule(m, rule, currentData, currentData.unit, team, rowStartEvents(key, m, currentData.unit, swapFrom.unit)) ?? true
            : true;
          if (isValid) expectedSwapIns.push(m.name);
        });
        // Hold moves can be held through the swap, with this one cast during them.
        let heldIn = moveData.inputType === 'Hold';
        for (let row = currentData.prevRow; row && row !== swapFrom; row = row.prevRow) heldIn ||= this._getModifiedMoveData(row.action)?.inputType === 'Hold';
        if (expectedSwapIns.length > 0 && !moveData.isSwapInDefault && !heldIn) {
          errors.push(`Standard swap-in expected. Must use: ${expectedSwapIns.join(' or ')}.`);
        }
      }
    }
  }

  // Cooldown wait over 3 frames, or null.
  _cooldownWaitWarning(row: any, moveName: string): string | null {
    return row.cdWaitTime > 3 ? `${moveName} needs ${formatFramesAsSeconds(row.cdWaitTime)} more ${COOLDOWN_WARNING_TAIL}` : null;
  }

  _rankOf(unit: string, team: any[]): number {
    return team.find(t => t.character === unit)?.rank ?? CHARACTER_DEFAULTS.rank;
  }

  _resolveDynamicMath(mathStr: string, currentData: any, unitName: string, team: any[]): number | string {
    // @Default-only math skips building the full context.
    const ctx = readsOnlyDefaults(mathStr) ? DEFAULTS_ONLY_CTX : ContextManager.buildContext(currentData, unitName, team);
    if (!ctx) return 0;
    return asDslResult(String(mathStr), DSLParser.evaluateMath(mathStr, ctx, unitName));
  }

  // Applies one effect. ALWAYS listeners sit out the events they fire.
  _processEffect(effect: Effect, currentData: any, unitName: string, activeTeam: string[], activeRows: any[], currentIndex: number, team: any[]): void {
    const { [ALWAYS_SOURCE]: alwaysListener, ...plainEffect } = effect;
    if (effect.type === ALWAYS_CHECK) {
      if (EventManager.applying.has(alwaysListener)) return;
      const { listener, activeUnitName } = effect as any;
      EventManager.checkAlways(listener, currentData, activeUnitName, team)
        .forEach(eff => this._processEffect(eff, currentData, eff.provider || unitName, activeTeam, activeRows, currentIndex, team));
      return;
    }
    if (!alwaysListener || EventManager.applying.has(alwaysListener)) {
      this._applyEffect(plainEffect, currentData, unitName, activeTeam, activeRows, currentIndex, team);
      return;
    }
    EventManager.applying.add(alwaysListener);
    try {
      this._applyEffect(plainEffect, currentData, unitName, activeTeam, activeRows, currentIndex, team);
    } finally {
      EventManager.applying.delete(alwaysListener);
    }
  }

  _applyEffect(effect: Effect, currentData: any, unitName: string, activeTeam: string[], activeRows: any[], currentIndex: number, team: any[]): void {
    const resolvedEffect = { ...effect };
    const resolve = (val: any) => isDslExpr(val, true) ? this._resolveDynamicMath(val, currentData, unitName, team) : val;
    const isBuff = isBuffEffect(resolvedEffect);
    if (!isBuff) {
      // Per-rank list ("8/10/12/14/16"): pick by weapon rank.
      const value = CommonUtils.isRankValue(resolvedEffect.value)
        ? CommonUtils.parseRankValue(resolvedEffect.value, this._rankOf(effect.provider || unitName, team))
        : resolvedEffect.value;
      resolvedEffect.value = resolve(value);
    }
    resolvedEffect.duration = resolve(resolvedEffect.duration) as number;
    if (resolvedEffect.maxStacks !== undefined) resolvedEffect.maxStacks = resolve(resolvedEffect.maxStacks) as number;
    if (resolvedEffect.maxStacksPerSource !== undefined) resolvedEffect.maxStacksPerSource = resolve(resolvedEffect.maxStacksPerSource) as number;

    const originalProvider = resolvedEffect.provider;
    const namesUnit = !isPlaceholderProvider(originalProvider);
    if (!resolvedEffect.source) resolvedEffect.source = namesUnit ? originalProvider : currentData.moveName;
    if (!namesUnit || originalProvider === resolvedEffect.source) resolvedEffect.provider = unitName;

    const heldForIntro = resolvedEffect.startsOnIntro && this._outroBuffStart(currentData.nextRow, currentData, team) > 0;
    if (heldForIntro || isNextTarget(resolvedEffect.target)) {
      if (!currentData.pendingNextBuffs) currentData.pendingNextBuffs = [];
      currentData.pendingNextBuffs.push(resolvedEffect);
      return;
    }

    const targetUnits = this._resolveTargets(resolvedEffect.target, unitName, activeTeam, activeRows, currentIndex);
    if (resolvedEffect.type === 'tracker') this._handleTracker(resolvedEffect, currentData, unitName, activeTeam, activeRows, team);
    else if (resolvedEffect.type === 'cooldown') {
      targetUnits.forEach(t => {
        const key = scopedKey(t, resolvedEffect.name);
        (currentData.cooldowns ??= {})[key] = resolvedEffect.value;
        this._cooldownOwners.set(key, { unit: t, name: resolvedEffect.name || '' });
      });
      this._logTimeline(currentData);
    }
    else if (isBuff) this._updateActiveBuffs(resolvedEffect, currentData, targetUnits, activeTeam, activeRows, team);
    else if (resolvedEffect.type === 'resource') this._handleResourceEffect(resolvedEffect, currentData, targetUnits, team);
    else if (resolvedEffect.type === 'buffAction') this._handleBuffActionEffect(resolvedEffect, currentData, targetUnits, activeTeam, activeRows, team);
    else if (resolvedEffect.type === 'time_scale') { if (!currentData.timeScales) currentData.timeScales = {}; currentData.timeScales['ts_' + Math.random()] = resolvedEffect; }
  }

  _handleResourceEffect(resolvedEffect: Effect, currentData: any, targetUnits: string[], team: any[]): void {
    const amt = parseFloat(String(resolvedEffect.value || '0')) || 0;
    const resKey = resolvedEffect.name;
    if (!resKey) return;
    // Only hit resources (rateScaled) use regen/buildup rates.
    const scaled = resolvedEffect.rateScaled === true;
    const provider = resolvedEffect.provider || currentData.unit;
    // Enemy pool, at the causing unit's rate.
    if (isEnemyResource(resKey)) return this._changeResource(currentData, resKey, provider, amt, team, scaled, resolvedEffect.moveTags);
    targetUnits.forEach(tName => this._applyUnitResource(currentData, resKey, tName, amt, team, scaled ? provider : undefined, resolvedEffect.moveTags));
  }

  _handleBuffActionEffect(effect: Effect, currentData: any, targetUnits: string[], activeTeam: string[], activeRows: any[], team: any[]): void {
    targetUnits.forEach(targetName => {
      const buffKey = scopedKey(targetName, effect.name);
      const buff = currentData.activeBuffs?.[buffKey];
      if (buff) {
        markBuffsChanged(currentData);
        if (effect.action === 'pause') buff.isPaused = true;
        else if (effect.action === 'resume') buff.isPaused = false;
        else if (effect.action === 'extend' && effect.value !== undefined) {
          buff.duration = (buff.duration || 0) + parseFloat(String(effect.value));
          this._refreshedBuffs.add(buffKey);
        }
        else if (effect.action === 'remove' || effect.action === 'consume') {
          // Remove and Consume share stack math; only the fired event differs.
          buff.stacks = stacksAfterSpending(buff.stacks || 1, effect.value !== undefined ? effect.value : 'ALL', true);
          if ((buff.stacks || 0) <= 0) {
            if (buff.linkedTracker && currentData.trackers) currentData.trackers[buff.linkedTracker] = 0;
            delete currentData.activeBuffs[buffKey];
          }
          this._logTimeline(currentData);
          this._fire(effect.action === 'consume' ? 'OnBuffConsume' : 'OnBuffRemove', eventModifier(effect.name), currentData, effect.provider || currentData.unit, activeTeam, activeRows, team);
        }
      }
    });
    this._logTimeline(currentData);
  }

  _resolveTargets(targetStr: string | undefined, unitName: string, activeTeam: string[], activeRows: any[], currentIndex: number): string[] {
    if (targetStr === '@Self') return [unitName];
    if (targetStr === '@Team') return [...activeTeam];
    if (targetStr === '@TeamOthers') return activeTeam.filter(c => c !== unitName);
    // @Target is an alias of @Enemy.
    if (targetStr === '@Enemy' || targetStr === '@Target') return ['Enemy'];
    if (targetStr === '@Active') return ['Active'];
    // The unit on field as it applies; unlike @Active, the buff stays with them.
    if (targetStr === '@OnField') return [activeRows?.[currentIndex]?.unit || unitName];
    if (targetStr === '@Next') {
      if (activeRows && currentIndex + 1 < activeRows.length) return [activeRows[currentIndex + 1].unit];
      return ['Next'];
    }
    return [targetStr || unitName];
  }

  _handleTracker(effect: Effect, currentData: any, unitName: string, activeTeam: string[], activeRows: any[], team: any[]): void {
    if (!currentData.trackers) currentData.trackers = {};
    const action = effect.action || 'add';
    const name = effect.name || '';
    const amount = effect.value !== undefined ? parseFloat(String(effect.value)) : 1;

    // Deletes the key entirely.
    if (action === 'delete') {
      if (currentData.trackers[name] === undefined) return;
      delete currentData.trackers[name];
      // Ownership bookkeeping for Hold_Start.
      if (name === 'Hold_Start') {
        delete currentData.trackers.Hold_Unit;
        delete currentData.trackers.Hold_Input;
        const config = DataLoader.mechanicsDB[currentData.action]?.holdConfig || {};
        const retain = config.retainCursor ?? MECHANICS_NOTATION.HOLD_DEFAULTS.RETAIN_CURSOR;
        if (retain) {
          currentData.trackers.Cursor_Accumulated = currentData.trackers.Cursor_Pos || 0;
        } else {
          delete currentData.trackers.Cursor_Accumulated;
          currentData.trackers.Cursor_Pos = 0;
        }
      }
      this._fireTrackerEvents(['OnTrackerChanged', 'OnTrackerRemove'], name, currentData, unitName, activeTeam, activeRows, team);
      return;
    }

    const currentVal = currentData.trackers[name] || 0;
    let newVal = currentVal;
    let eventToEmit: string | null = null;

    if (action === 'add') {
      newVal = Math.max(0, Math.min(currentVal + amount, effect.max || Infinity));
      if (newVal > currentVal) eventToEmit = 'OnTrackerAdd';
      else if (newVal < currentVal) eventToEmit = 'OnTrackerRemove';
    } else if (action === 'remove') {
      newVal = Math.max(0, currentVal - amount);
      eventToEmit = 'OnTrackerRemove';
    } else if (action === 'consume') {
      // ALL/HALF/N stack math; unset means ALL.
      const spec = effect.value !== undefined ? effect.value : 'ALL';
      const remaining = stacksAfterSpending(currentVal, spec, false);
      newVal = spec === 'HALF' ? remaining : Math.max(0, remaining);
      eventToEmit = 'OnTrackerConsume';
    } else if (action === 'set' || action === 'copy') {
      newVal = parseFloat(String(effect.value)) || 0;
      if (newVal > currentVal) eventToEmit = 'OnTrackerAdd';
      else if (newVal < currentVal) eventToEmit = 'OnTrackerRemove';
    } else if (action === 'detonate' && currentVal > 0) {
      this._fireTrackerEvents(['OnTrackerDetonate'], name, currentData, unitName, activeTeam, activeRows, team);
      newVal = Math.max(0, currentVal - amount);
    }

    // Setting to 0 still creates the tracker (Hold at time 0).
    const createsTracker = (action === 'set' || action === 'copy') && currentData.trackers[name] === undefined;
    if (newVal === currentVal && action !== 'detonate' && !createsTracker) return;

    currentData.trackers[name] = newVal;

    // Stamp the hold's owner so other units' rows ignore it.
    if (name === 'Hold_Start') {
      currentData.trackers.Hold_Unit = unitName;
      // Pairs the Hold with its Release by input.
      const pressMove = DataLoader.mechanicsDB[currentData.action];
      const inputTag = pressMove?.input;
      if (inputTag) currentData.trackers.Hold_Input = inputTag;
      // Clamp: start from the current forte value unless a cursor was retained.
      const releaseConfig = DataLoader.findHoldReleaseConfig(unitName, inputTag);
      if (releaseConfig?.cursorMode === 'clamp' && currentData.trackers.Cursor_Accumulated === undefined) {
        const slot = releaseConfig.forteSlot || MECHANICS_NOTATION.HOLD_DEFAULTS.FORTE_SLOT;
        currentData.trackers.Cursor_Accumulated = currentData[slot]?.[unitName] || 0;
      }
    }

    this._logTimeline(currentData);
    if (action !== 'detonate') {
      this._fireTrackerEvents(eventToEmit ? ['OnTrackerChanged', eventToEmit] : ['OnTrackerChanged'], name, currentData, unitName, activeTeam, activeRows, team, effect.source);
    }
  }

  // Logs buff/tracker/cooldown changes since the last call to currentData.timelineEvents.
  _logTimeline(currentData: any): void {
    if (!this._run.hitLog || this._dryRun) return;
    const now = this.currentGlobalGameTime;
    const events: any[] = (currentData.timelineEvents ||= []);
    const buffs = currentData.activeBuffs || {};

    for (const key in buffs) {
      const buff = buffs[key];
      const stacks = buff.stacks || 0;
      const sig = `${buff.stat ?? ''}|${buff.value ?? ''}|${buff.label ?? ''}`;
      const prev = this._buffWatch.get(key);
      const change = !prev ? 'start'
        : prev.sig !== sig || this._refreshedBuffs.has(key) ? 'refresh'
        : prev.stacks !== stacks ? 'stacks'
        : null;
      if (!change) continue;
      this._buffWatch.set(key, { sig, stacks });
      events.push({
        kind: 'buff', change, t: this._buffRanOutAt.get(key) ?? now, key, info: timelineBuffInfo(buff), stacks,
        // Seconds left (longest-lived stack).
        remaining: buff.duration ?? (buff.durations?.length ? Math.max(...buff.durations) : undefined)
      });
    }
    for (const key of [...this._buffWatch.keys()]) {
      if (key in buffs) continue;
      this._buffWatch.delete(key);
      events.push({ kind: 'buff', change: 'end', t: this._buffRanOutAt.get(key) ?? now, key });
    }
    this._refreshedBuffs.clear();

    const trackers = currentData.trackers || {};
    for (const name in trackers) {
      const value = Number(trackers[name]);
      if (!isTimelineTracker(name) || isNaN(value) || this._trackerWatch.get(name) === value) continue;
      this._trackerWatch.set(name, value);
      events.push({ kind: 'tracker', t: now, name, value });
    }
    for (const name of [...this._trackerWatch.keys()]) {
      if (name in trackers) continue;
      this._trackerWatch.delete(name);
      events.push({ kind: 'tracker', t: now, name, value: 0 });
    }

    // Cooldowns log on start, restart, reduction, or charge count change.
    const timers = new Map<string, { remaining: number; until: number; charges?: number }>();
    for (const key in currentData.cooldowns || {}) {
      const left = currentData.cooldowns[key];
      timers.set(key, { remaining: left, until: left });
    }
    for (const key in currentData.chargeCooldowns || {}) {
      const pending: number[] = currentData.chargeCooldowns[key];
      if (pending.length > 0) timers.set(key, { remaining: Math.min(...pending), until: Math.max(...pending), charges: pending.length });
    }
    const runsOut = (at: number, seconds: number) => Math.min(now, at + secondsToFrames(seconds));
    for (const [key, timer] of timers) {
      const prev = this._cooldownWatch.get(key);
      if (prev && prev.charges === timer.charges) {
        // Mid-segment reads can lag; only clear rises/drops count.
        const expected = prev.remaining - framesToSeconds(toFrames(now - prev.at));
        if (timer.remaining <= prev.remaining + 0.05 && timer.remaining >= expected - 0.05) continue;
      }
      this._cooldownWatch.set(key, { ...timer, at: now });
      const owner = this._cooldownOwners.get(key) ?? { unit: key.split('_')[0], name: key.slice(key.indexOf('_') + 1) };
      const t = prev && timer.charges !== undefined && (timer.charges ?? 0) < (prev.charges ?? 0) ? runsOut(prev.at, prev.remaining) : now;
      events.push({ kind: 'cooldown', t, ...timelineCooldownInfo(key, owner.unit, owner.name), remaining: timer.remaining, charges: timer.charges });
    }
    for (const [key, prev] of [...this._cooldownWatch]) {
      if (timers.has(key)) continue;
      this._cooldownWatch.delete(key);
      events.push({ kind: 'cooldown', change: 'end', t: runsOut(prev.at, prev.until), key });
    }
  }

  _updateActiveBuffs(buffDef: Effect, currentData: any, targetUnits: string[], activeTeam: string[], activeRows: any[], team: any[]): void {
    const buffName = buffDef.name || '';
    if (buffDef.stat || buffDef.label) {
      this._localBuffCache[buffName] = cloneJson(buffDef);
    } else {
      let cachedTemplate: Effect | null | undefined = this._localBuffCache[buffName];
      if (!cachedTemplate) {
        if (this._globalBuffCache[buffName] === undefined) {
          const template = Object.values(DataLoader.mechanicsDB)
            .flatMap(m => m.effects || [])
            .find(e => isBuffEffect(e) && e.name === buffDef.name && (e.stat || e.label));
          this._globalBuffCache[buffName] = template ? cloneJson(template) : null;
        }
        cachedTemplate = this._globalBuffCache[buffName];
        if (cachedTemplate) this._localBuffCache[buffName] = cachedTemplate;
      }
      if (cachedTemplate) {
        const template = cachedTemplate as Record<string, any>;
        for (const key in template) {
          if ((buffDef as any)[key] === undefined) (buffDef as any)[key] = typeof template[key] === 'object' ? cloneJson(template[key]) : template[key];
        }
      }
    }

    // Unset or unreadable: permanent.
    const duration = parseFloat(String(isDslExpr(buffDef.duration, true)
      ? this._resolveDynamicMath(buffDef.duration, currentData, currentData.unit, team)
      : buffDef.duration));
    const effDuration = isNaN(duration) ? GAME_DEFAULTS.permanentDuration : duration;
    // Template-filled caps may still be DSL.
    (['maxStacks', 'maxStacksPerSource'] as const).forEach(key => {
      if (isDslExpr(buffDef[key], true)) buffDef[key] = Number(this._resolveDynamicMath(String(buffDef[key]), currentData, currentData.unit, team));
    });
    const val = CommonUtils.isRankValue(buffDef.value)
      ? CommonUtils.parseRankValue(buffDef.value, this._rankOf(buffDef.provider || currentData.unit, team))
      : buffDef.value;

    targetUnits.forEach(targetName => {
      const key = scopedKey(targetName, buffDef.name);
      if (!currentData.activeBuffs) currentData.activeBuffs = {};
      const existingBuff = currentData.activeBuffs[key];
      // maxStacksPerSource: each source adds up to its share; counts reset when the buff ends.
      const perSource = buffDef.maxStacksPerSource !== undefined ? Number(buffDef.maxStacksPerSource) : undefined;
      const sourceKey = buffDef.source || buffDef.provider || '';
      const requestedStacks = buffDef.stacks !== undefined ? parseInt(String(buffDef.stacks), 10) : 1;
      const addedStacks = perSource === undefined ? requestedStacks
        : Math.max(0, Math.min(requestedStacks, perSource - (existingBuff?.sourceStacks?.[sourceKey] || 0)));
      let actuallyAddedStacks: number;

      // False for a no-op re-application.
      let changed = true;
      if (existingBuff) {
        const before = { label: existingBuff.label, stat: existingBuff.stat, value: existingBuff.value, stacks: existingBuff.stacks };
        if (buffDef.label) existingBuff.label = buffDef.label;
        if (buffDef.stat) existingBuff.stat = buffDef.stat;
        if (buffDef.value !== undefined) existingBuff.value = val;
        if (buffDef.expireBehavior) existingBuff.expireBehavior = buffDef.expireBehavior;
        const oldStacks = existingBuff.stacks || 0;
        const maxStacks = Number(buffDef.maxStacks) || 1;
        existingBuff.stacks = Math.min(oldStacks + addedStacks, maxStacks);
        actuallyAddedStacks = existingBuff.stacks - oldStacks;
        if (perSource !== undefined) (existingBuff.sourceStacks ??= {})[sourceKey] = (existingBuff.sourceStacks[sourceKey] || 0) + actuallyAddedStacks;
        if (buffDef.stackBehavior === 'separate') {
          if (!existingBuff.durations) existingBuff.durations = [];
          for (let i = 0; i < addedStacks; i++) existingBuff.durations.push(effDuration);
          existingBuff.durations = existingBuff.durations.sort((a: number, b: number) => b - a).slice(0, maxStacks);
        } else {
          existingBuff.duration = effDuration;
          if (effDuration < GAME_DEFAULTS.permanentDuration) this._refreshedBuffs.add(key);
          else changed = before.label !== existingBuff.label || before.stat !== existingBuff.stat
            || before.value !== existingBuff.value || before.stacks !== existingBuff.stacks;
        }
      } else {
        currentData.activeBuffs[key] = {
          ...buffDef,
          value: val,
          target: targetName,
          // Original selector (@Team, @Next...).
          appliesTo: buffDef.appliesTo ?? buffDef.target,
          stacks: addedStacks,
          maxDuration: effDuration,
          duration: buffDef.stackBehavior === 'separate' ? undefined : effDuration,
          durations: buffDef.stackBehavior === 'separate' ? [effDuration] : undefined,
          sourceStacks: perSource === undefined ? undefined : { [sourceKey]: addedStacks }
        };
        actuallyAddedStacks = addedStacks;
      }

      if (changed) {
        markBuffsChanged(currentData);
        this._logTimeline(currentData);
      }
      if (actuallyAddedStacks > 0) {
        this._fire('OnBuffAdd', eventModifier(buffDef.name), currentData, buffDef.provider || currentData.unit, activeTeam, activeRows, team);
      }
    });
  }

  // Hold cursor max: the forte slot's cap (default Forte 1).
  _getHoldMaxCap(charName: string, config: HoldConfig): number {
    const slot = config.forteSlot || MECHANICS_NOTATION.HOLD_DEFAULTS.FORTE_SLOT;
    const slotNum = holdSlotNumber(slot);
    const forteCount = parseInt(String(DataLoader.characterDB[charName]?.forteCount), 10) || 1;
    if (slotNum > forteCount) {
      console.warn(`[TimelineEngine] ${charName}'s hold config targets ${slot}, but the character only has ${forteCount} forte slot(s) -- falling back to forte1.`);
      return resourceCap(charName, forteKey(1));
    }
    return resourceCap(charName, slot);
  }
}

export const TimelineEngine = new TimelineEngineClass();