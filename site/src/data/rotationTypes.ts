import type { RankedDifficulty, RotationType } from '../types/results';
import { formatStars } from './difficulty';

// Keyed by the saved rotationType; unclassified = none saved.
export const ROTATION_TYPE_LABELS = { default: 'Default', optimized: 'Optimized', unclassified: 'Unclassified' } as const;
export type RotationTypeKey = keyof typeof ROTATION_TYPE_LABELS;

// What a rotation can be saved as, and filtered by.
export type SavedRotationType = NonNullable<RotationType>;
const SAVED_TYPES: SavedRotationType[] = ['default', 'optimized'];
export const ROTATION_TYPE_OPTIONS = SAVED_TYPES
  .map(value => ({ value, label: ROTATION_TYPE_LABELS[value] }));

// Older files: Default was saved as 'linear', and Quickswap (now Optimized) was a type of its own.
const LEGACY_TYPES: Record<string, SavedRotationType> = { linear: 'default', quickswap: 'optimized' };
export const rotationTypeKey = (type: RotationType | string | undefined): RotationTypeKey =>
  (type && LEGACY_TYPES[type]) || (type as SavedRotationType | null | undefined) || 'unclassified';

/** e.g. "Default · 1.6★"; without the stars until rated. */
export const rotationTypeLabel = (type: RotationType | undefined, difficulty?: Pick<RankedDifficulty, 'stars'>): string =>
  `${ROTATION_TYPE_LABELS[rotationTypeKey(type)]}${difficulty ? ` · ${formatStars(difficulty.stars)}` : ''}`;
