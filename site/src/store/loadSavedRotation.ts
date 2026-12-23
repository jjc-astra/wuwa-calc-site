import { useRosterStore } from './useRosterStore';
import { useRotationStore } from './useRotationStore';
import type { RotationRowFields } from './useRotationStore';
import type { TeamSlot, EnemyStats } from '../types';
import { calculatorPath } from '../config/routes';
import { goTo } from '../hooks/useRoute';

/** Loads a saved team, target and rotation. The team is awaited first. */
export async function loadSavedRotation(saved: {
  team: TeamSlot[];
  rotation: RotationRowFields[];
  settings?: Parameters<ReturnType<typeof useRotationStore.getState>['importRotation']>[1];
  enemy?: EnemyStats;
}): Promise<void> {
  if (saved.enemy) useRosterStore.getState().setEnemy(saved.enemy);
  await useRosterStore.getState().importTeam(saved.team);
  useRotationStore.getState().importRotation(saved.rotation, saved.settings);
}

/** Loads a saved rotation and shows it in the Calculator. */
export async function openInCalculator(saved: Parameters<typeof loadSavedRotation>[0]): Promise<void> {
  await loadSavedRotation(saved);
  goTo(calculatorPath(2));
}
