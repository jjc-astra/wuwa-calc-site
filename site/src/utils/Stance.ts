import type { MechanicNode, StanceChange } from '../types';
import { toFrames } from './Frames';

// Stance changes in authored order; legacy stanceResult/stanceTime reads as one.
export function getStanceChanges(node: MechanicNode): StanceChange[] {
  if (node.stanceChanges) return node.stanceChanges;
  if (node.stanceResult && node.stanceResult !== 'Retain') {
    return [{ stance: node.stanceResult, time: node.stanceTime ?? toFrames(0) }];
  }
  return [];
}

export const stanceChangeFrames = (change: StanceChange): number => parseFloat(String(change.time)) || 0;

// By time; ties keep authored order.
export function sortedStanceChanges(node: MechanicNode): Array<{ stance: StanceChange['stance']; frame: number }> {
  return getStanceChanges(node)
    .map(c => ({ stance: c.stance, frame: stanceChangeFrames(c) }))
    .sort((a, b) => a.frame - b.frame);
}

/** An off-field unit's stance: as it left, plus changes its off-field animation has reached by `now` (real time; motion stops push `start` back). */
export function returningStance(state: any, unit: string, now: number): string | undefined {
  let stance = state.unitStances?.[unit];
  const track = state.unitOffFieldStances?.[unit];
  for (const change of track?.changes || []) {
    if (now - track.start >= change.frame) stance = change.stance;
  }
  return stance;
}
