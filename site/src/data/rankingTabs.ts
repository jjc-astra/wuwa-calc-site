// The Rankings tabs: each DPS window, and difficulty.
import { DPS_WINDOWS } from './dpsWindows';
import type { DpsWindowKey } from './dpsWindows';

export const DIFFICULTY_TAB = 'difficulty';
export type RankingTab = DpsWindowKey | typeof DIFFICULTY_TAB;

export const RANKING_TABS: Array<{ id: RankingTab; label: string }> = [
  ...DPS_WINDOWS.map(window => ({ id: window.key, label: window.label })),
  { id: DIFFICULTY_TAB, label: 'Difficulty' }
];

/** The window a tab's DPS comes from; Difficulty shows 2-Min. */
export const windowOfTab = (tab: RankingTab): DpsWindowKey => (tab === DIFFICULTY_TAB ? 'twoMin' : tab);
