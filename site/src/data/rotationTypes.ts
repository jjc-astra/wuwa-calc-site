import type { RotationType } from '../types/results';

// Keyed by the saved rotationType; unclassified = none saved.
export const ROTATION_TYPE_LABELS = { linear: 'Default', unclassified: 'Optimized', quickswap: 'Quickswap' } as const;
export type RotationTypeKey = keyof typeof ROTATION_TYPE_LABELS;

export const ROTATION_TYPE_OPTIONS = (Object.keys(ROTATION_TYPE_LABELS) as RotationTypeKey[])
  .map(value => ({ value, label: ROTATION_TYPE_LABELS[value] }));

export const rotationTypeKey = (type: RotationType | undefined): RotationTypeKey => type ?? 'unclassified';
