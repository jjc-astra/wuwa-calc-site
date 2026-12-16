import type { RotationType } from '../types/results';

// Keyed by the saved rotationType; unclassified = none saved.
export const ROTATION_TYPE_LABELS = { linear: 'Default', optimized: 'Optimized', quickswap: 'Quickswap', unclassified: 'Unclassified' } as const;
export type RotationTypeKey = keyof typeof ROTATION_TYPE_LABELS;

// What a rotation can be saved as, and filtered by.
export type SavedRotationType = NonNullable<RotationType>;
const SAVED_TYPES: SavedRotationType[] = ['linear', 'optimized', 'quickswap'];
export const ROTATION_TYPE_OPTIONS = SAVED_TYPES
  .map(value => ({ value, label: ROTATION_TYPE_LABELS[value] }));

export const rotationTypeKey = (type: RotationType | undefined): RotationTypeKey => type ?? 'unclassified';
