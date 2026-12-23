import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { persistStorage } from '../utils/safeLocalStorage';
import type { GuideConfig } from '../components/guide/guideModel';
import type { RangeValue } from '../components/common/RangeSlider';

// Last Character Guide selection per character.
export interface GuideSelection {
  config: GuideConfig | null;
  rankRange: RangeValue;
  addedWeapons?: string[];
  // Show Inputs (default off).
  showInputs?: boolean;
}

interface GuideSelectionState {
  selections: Record<string, GuideSelection>;
  setSelection: (character: string, selection: GuideSelection) => void;
}

export const useGuideSelectionStore = create<GuideSelectionState>()(
  persist(
    set => ({
      selections: {},
      setSelection: (character, selection) => set(state => ({ selections: { ...state.selections, [character]: selection } }))
    }),
    {
      name: 'wuwa_guide_selection',
      storage: persistStorage(),
      version: 1,
      // Version 0 saved Show Inputs as on with every pick.
      migrate: saved => {
        const { selections = {} } = (saved ?? {}) as Partial<GuideSelectionState>;
        return {
          selections: Object.fromEntries(Object.entries(selections).map(([name, sel]) => [name, { ...sel, showInputs: false }]))
        } as GuideSelectionState;
      }
    }
  )
);
