// Difficulty rating constants: points per press, the factors on top, and the scale.

/** How a press is made, easiest to hardest. Each earns its points; the rating is points per real second. */
export const PRESS_STYLES = {
  spam: { points: 0.25, label: 'Same button' },
  parallel: { points: 0.5, label: 'Echo alongside a move' },
  // Next move can't cut this one, or does nothing until ready: safe to press early.
  mash: { points: 1, label: 'Mashable press' },
  intro: { points: 1, label: 'Outro swap' },
  instantSwapIn: { points: 1.5, label: 'Cancelled swap-in' },
  instant: { points: 1.5, label: 'Instant cancel' },
  instantDodge: { points: 2.5, label: 'Instant dodge cancel' },
  // Concerto filled on the last move, or a teammate's buff about to end.
  tightIntro: { points: 2.5, label: 'Outro swap, nothing to spare' },
  instantJump: { points: 3, label: 'Instant jump cancel' },
  // On top of the swap's own points.
  cooldownSwap: { points: 3, label: 'Swap right on cooldown' },
  cancel: { points: 4, label: 'Timed cancel' },
  defaultSwap: { points: 4, label: 'Quickswap' },
  dodge: { points: 4.5, label: 'Dodge cancel' },
  // Pressed early it casts another move.
  gate: { points: 4.5, label: 'Gauge or cooldown wait' },
  partial: { points: 5, label: 'Partial cancel' },
  partialDodge: { points: 5.5, label: 'Partial dodge cancel' },
  jump: { points: 5.5, label: 'Jump cancel' },
  partialJump: { points: 6, label: 'Partial jump cancel' },
  release: { points: 6, label: 'Timed release' },
  swap: { points: 6, label: 'Quickswap into another move' },
  swapCancel: { points: 8, label: 'Swap into a cancel' },
  // The move that cuts a jump on frame 0 (jump cancel cancel); the jump scores as a jump cancel.
  jcc: { points: 9, label: 'Jump cancel cancel (JCC)' },
  comboSwap: { points: 9, label: 'Swap back mid-combo' },
  tightComboSwap: { points: 15, label: 'Tight swap back mid-combo' }
} as const satisfies Record<string, { points: number; label: string }>;
export type PressStyle = keyof typeof PRESS_STYLES;

// Seconds unless noted.
export const DIFFICULTY = {
  window: 5,
  step: 0.5,
  // The start counts less (easy to reset from): startWeight rising to 1.
  warmUp: 8,
  startWeight: 0.3,
  // Presses this soon after the last one, and swaps this soon after the last swap, earn rushMult.
  rushGap: 0.25,
  rushStay: 0.5,
  rushMult: 1.5,
  // Frames left in a combo window that make a swap back tight.
  tightComboFrames: 10,
  // A buff with less than this left at the Outro has nothing to spare.
  tightBuff: 1,
  // Teammate buffs shorter or longer than these aren't planned around.
  buffRange: [10, 100],
  // Swapping back as the cooldown ends: within onCooldown of it, with less than cooldownBuffer since the last press.
  onCooldown: 0.05,
  cooldownBuffer: 0.5,
  // Share of the line that counts as the hardest stretch, and its weight in the rating.
  peakShare: 0.1,
  peakWeight: 0.15,
  // The chart's peak zone runs while the line keeps this share of its tallest point.
  peakZoneDepth: 0.5,
  // Exponent on how many different 3-move strings there are.
  variety: 0.25,
  // Weight of the 2-minute DPS lost with slower reactions, averaged over these multiples.
  reactionWeight: 3,
  reactionScales: [1.5, 2, 2.5]
} as const;

// Medians and maximum over wuwalab's 207 verified rotations (scripts/units/difficulty.py).
export const DIFFICULTY_REFERENCE = { average: 2.9197, peak: 8.0987, strings: 80, medianScore: 1.0737, hardestScore: 4.3274 } as const;

export const MAX_STARS = 5;
export const formatStars = (stars: number): string => `${stars.toFixed(1)}★`;
/** Score as a share of the hardest rotation -> stars. Past the end it nears MAX_STARS without reaching it. */
export const DIFFICULTY_CURVE: ReadonlyArray<readonly [share: number, stars: number]> = [[0, 0], [0.1, 1.6], [0.2, 2.7], [0.4, 3.95], [0.7, 4.65], [1, 4.9]];
