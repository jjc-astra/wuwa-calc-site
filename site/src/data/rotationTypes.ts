import type { RankedDifficulty, RotationType } from '../types/results';
import { formatStars } from './difficulty';

// Keyed by the saved rotationType; unclassified = none saved.
export const ROTATION_TYPE_LABELS = { linear: 'Default', optimized: 'Optimized', unclassified: 'Unclassified' } as const;
export type RotationTypeKey = keyof typeof ROTATION_TYPE_LABELS;

// What a rotation can be saved as, and filtered by.
export type SavedRotationType = NonNullable<RotationType>;
const SAVED_TYPES: SavedRotationType[] = ['linear', 'optimized'];
export const ROTATION_TYPE_OPTIONS = SAVED_TYPES
  .map(value => ({ value, label: ROTATION_TYPE_LABELS[value] }));

// Quickswap was a type of its own; files saved with it count as Optimized.
export const rotationTypeKey = (type: RotationType | 'quickswap' | undefined): RotationTypeKey => (type === 'quickswap' ? 'optimized' : type ?? 'unclassified');

/** e.g. "Default · 1.6★"; without the stars until rated. */
export const rotationTypeLabel = (type: RotationType | undefined, difficulty?: Pick<RankedDifficulty, 'stars'>): string =>
  `${ROTATION_TYPE_LABELS[rotationTypeKey(type)]}${difficulty ? ` · ${formatStars(difficulty.stars)}` : ''}`;
