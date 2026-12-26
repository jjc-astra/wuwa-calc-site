import type { Frames } from '../utils/Frames';
import type { ElementName, EchoStatKey } from '../data/gameVocab';

// --- EQUIPMENT & STAT TYPES ---
export type WeaponType = 'Broadblade' | 'Sword' | 'Rectifier' | 'Gauntlets' | 'Pistols';
export type ElementType = ElementName;
export type ScalarStat = 'ATK' | 'DEF' | 'HP';

/** Engine run options. `reactionTime`: add GAME_DEFAULTS.reactionTime / gateReactionTime where the player reacts (default on); `reactionScale`: multiplies both. Swaps always take swapTime. */
export interface RunOptions {
  startEnergy?: boolean;
  startConcerto?: boolean;
  reactionTime?: boolean;
  reactionScale?: number;
}

export interface BaseStats {
  baseAtk?: number;
  baseHP?: number;
  baseDef?: number;
  baseCritRate?: number;
  baseCritDmg?: number;
  maxEnergy?: number;
  forteCount?: number;
  [key: string]: any;
}

export interface CharacterData extends BaseStats {
  weaponType: WeaponType;
  element: ElementType;
  rarity: number;
  talentStat1?: string;
  talentVal1?: string;
  talentStat2?: string;
  talentVal2?: string;
  skillGroupNames?: Record<string, string>;
  forteCount?: number;
  // Two-mode character (e.g. Strain/Rupture).
  isDualMode?: boolean;
  mode1Name?: string;
  mode2Name?: string;
  [key: string]: any;
}

export interface WeaponData {
  weaponType: WeaponType;
  rarity: number;
  // 'concerto': the 4 stars that restore Concerto Energy; other 4 stars have none.
  tier?: 'limited' | 'standard' | 'concerto';
  baseAtk: number;
  subStatType?: string;
  subStatValue?: string;
  [key: string]: any;
}

export interface SubstatEntry {
  name: string;
  value: number | string;
}

export interface EchoSlotData {
  mainStat: string;
  substats: SubstatEntry[];
}

export type EntityFolder = 'characters' | 'weapons' | 'sets' | 'echoes' | 'system';

// A mechanics entity: a slot's equipped item, or System.
export interface EntityRef {
  folder: EntityFolder;
  name: string;
}

export interface TeamSlot {
  index: number;
  character: string;
  sequence: number;
  mode: string;
  weapon: string;
  rank: number;
  layout: string;
  mainSet: string;
  subSet: string;
  // 1pc mainSet only: sets for the other 4 echoes.
  subSet2a: string;
  subSet2b: string;
  mainEcho: string;
  echoes: EchoSlotData[];
  echoStats: Record<string, number>;
}

export interface EnemyStats {
  level: number;
  res: number;
  hp: number;
}

// --- MECHANICS & DSL TYPES ---
export interface Effect {
  type?: 'buff' | 'buffAction' | 'resource' | 'tracker' | 'time_scale' | 'cooldown' | 'procced_mechanic' | 'alwaysCheck';
  name?: string;
  target?: string;
  stat?: string;
  value?: number | string;
  stacks?: number;
  maxStacks?: number | string;
  // Cap on the stacks one `source` can add; per-source counts live in sourceStacks.
  maxStacksPerSource?: number | string;
  sourceStacks?: Record<string, number>;
  duration?: number | string;
  stackBehavior?: 'resettable' | 'separate';
  expireBehavior?: 'clear' | 'drop_one' | 'drop_half' | 'keep';
  removeOnSwap?: boolean;
  // Outro buffs: held until the incoming Intro's `outroBuffStart`.
  startsOnIntro?: boolean;
  applyTo?: string | string[];
  action?: 'add' | 'set' | 'copy' | 'consume' | 'detonate' | 'remove' | 'delete' | 'pause' | 'resume' | 'extend';
  provider?: string;
  source?: string;
  // Source entity (character, weapon, echo, set or System).
  sourceOwner?: string;
  // Original selector (@Team, @Next...).
  appliesTo?: string;
  linkedTracker?: string;
  isPaused?: boolean;
  maxDuration?: number;
  durations?: number[];
  // From hitResources: scaled by Energy Regen / buildup rate.
  rateScaled?: boolean;
  // The hit's move tags, for applyTo-scoped buildup rates.
  moveTags?: Set<string>;
  [key: string]: any;
}

export interface HoldConfig {
  cursorSpeed?: number;
  cursorMode?: 'pingpong' | 'clamp' | 'loop';
  // Carry the cursor into the next hold.
  retainCursor?: boolean;
  // Forte slot setting the cursor max.
  forteSlot?: string;
  windowCenter?: string;
  windowSize?: string;
}

export interface StanceChange {
  stance: 'Grounded' | 'Midair';
  time: Frames | string;
  // Only applies when this holds as the move starts.
  triggerRule?: string;
  _compiledRule?: any;
}

export interface CancelTiming {
  time: Frames;
  hits?: number;
  triggerRule?: string;
  // A jump cutting the move here can itself be cut on frame 0 by the next move (jump cancel cancel).
  jcc?: boolean;
  _compiledRule?: any;
}

// A key the move can be cast with; no inputType is a press.
export interface InputBinding {
  input: string;
  inputType?: 'Hold' | 'Repeat' | 'Release';
}

// From `time` frames into the move, it has this priority (see MechanicNode.priorityTimeline).
export interface PriorityStep {
  time: Frames;
  priority: number | string;
}

export interface MechanicNode {
  name: string;
  category?: string;
  provider?: string;
  isPassive?: boolean;
  isSwapInDefault?: boolean;
  // Dual-mode restriction; omitted means both.
  modeScope?: 'mode1' | 'mode2' | 'both';
  triggerRule?: string;
  castTypes?: string[];
  dmgTypes?: string[];
  castResources?: Record<string, string | number | number[]>;
  hitResources?: Record<string, string | number | number[]>;
  hitMults?: (number | string)[];
  scalar?: ScalarStat;
  // Durations are Frames, except `cooldown` (seconds).
  actionDuration?: Frames | string;
  cooldown?: number | string;
  // Independent charges, each with its own recharge. Full at combat start.
  maxCharges?: number | string;
  // Another move whose cooldown starts with this one. Kept symmetric by CooldownPanel.
  shareCooldownWith?: string;
  swapTiming?: Frames | string;
  // Intros: frame the outgoing unit's startsOnIntro buffs begin (default 0).
  outroBuffStart?: Frames | string;
  // Pauses buffs and cooldowns while the move plays.
  freezeTime?: Frames | string;
  // Frames into the move the freeze begins (default 0).
  freezeStart?: Frames | string;
  // Pauses other units' moves after the cast.
  motionStop?: Frames | string;
  // Frames into the move the motion stop begins (default 0).
  motionStopStart?: Frames | string;
  comboWindow?: Frames | string;
  stanceReq?: 'Any' | 'Grounded' | 'Midair';
  // Read through getStanceChanges.
  stanceChanges?: StanceChange[];
  // Legacy; use stanceChanges.
  stanceResult?: 'Retain' | 'Grounded' | 'Midair';
  stanceTime?: Frames | string;
  input?: string;
  inputType?: InputBinding['inputType'];
  // Other inputs that also cast it. inputType 'Hold' here: carried on from the previous move's hold.
  altInputs?: InputBinding[];
  priority?: number | string;
  // Combo stage order among same-input moves of equal priority (@Move.IsNextInCombo only; cancels ignore it).
  comboOrder?: number;
  holdConfig?: HoldConfig;
  holdGroupId?: string;
  cancelTimings?: CancelTiming[];
  // Priority changes partway through the move; each drop opens a cancel for moves that now outrank it.
  priorityTimeline?: PriorityStep[];
  effects?: Effect[];
  damageTimeframe?: { start?: Frames | string; end?: Frames | string };
  // Frames for middle hits (hitFrames[0] is hit 2); null spreads evenly.
  hitFrames?: Array<Frames | string | null>;
  allowedHits?: number;
  // Checked as each hit lands (@Hit is readable); failing hits don't happen.
  hitCondition?: string;
  // Always cast in parallel with another move: no animation, only hit timings (some echoes).
  simultaneous?: boolean;
  // Offers Simultaneous timing: may be cast in parallel with the previous move (Sanhua's Forte Hold).
  allowSimultaneous?: boolean;
  // Name of the move this is a version of (a tap's Hold, a mid-air cast): references to that name cover this one too.
  variantOf?: string;
  // A System passive that acts as the unit whose event fires it -- its @Self, and what it applies -- not as System.
  actsForUnit?: boolean;
  _compiledRule?: any;
}

// --- COMBAT CALCULATOR TYPES ---
export interface BuffTotals {
  percentAtk: number;
  flatAtk: number;
  percentHP: number;
  flatHP: number;
  percentDef: number;
  flatDef: number;
  critRate: number;
  critDamage: number;
  dmgBonus: number;
  dmgAmp: number;
  tuneBreakBoost: number;
  dmgTaken: number;
  multiplicativeMult: number;
  additiveMult: number;
  reduceRes: number;
  ignoreRes: number;
  reduceDef: number;
  ignoreDef: number;
}

// A move's caster, namespace and "@Owner(Move Name)" pointer.
export interface MoveOrigin {
  caster: string;
  owner: string;
  ref: string;
}

export interface HitConfig {
  hitMult: number | string;
  provider: string;
  dmgTypes?: string[];
  castTypes?: string[];
  scalar?: ScalarStat | string;
  title?: string;
  isOpen?: boolean;
  actionId?: string;
  moveName?: string;
  moveRef?: string;
  variantOf?: string;
  gameTime?: Frames;
  // Stat-reading DSL multiplier, for `restat` pricing.
  statScaledMult?: string;
  // Sub-hit index within actionId.
  hitIndex?: number;
}

export interface DamageInstanceResult {
  title: string;
  // Crit-averaged.
  total: number;
  nonCrit: number;
  crit: number;
  isOpen: boolean;
  gameTime?: Frames;
  formulaUsed: 'Standard' | 'Tune' | 'NegativeStatus';
  data: {
    activeBuffs: Record<string, Effect>;
    baseMult: string;
    pctMult: number;
    flatMult: number;
    calcBreakdown: string;
    castTypes: string;
    dmgTypes: string;
    scalarLabel: string;
    scalarValue: number;
    critRate: number;
    critDmg: number;
    dmgBonus: number;
    multiplicativeMult: number;
    additiveMult: number;
    dmgAmp: number;
    dmgTaken: number;
    reduceRes: number;
    ignoreRes: number;
    reduceDef: number;
    ignoreDef: number;
    [key: string]: any;
  };
}

export interface CalculatedStats extends Record<EchoStatKey, number> {
  baseAtk: number;
  baseHP: number;
  baseDef: number;
  atk: number;
  hp: number;
  def: number;
  talentAtkPct?: number;
  tuneBreakBoost: number;
  offTuneBuildupRate: number;
  forteBuildupRate: number;
  [key: string]: number | undefined;
}
