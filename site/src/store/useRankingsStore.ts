import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { persistStorage } from '../utils/safeLocalStorage';
import { DataLoader } from '../utils/DataLoader';
import { checkResultsFreshness } from '../utils/dataFreshness';
import type { RankingIndexEntry, ResultsFile, DpsWindowKey } from '../types/results';
import { dpsFieldOf } from '../data/dpsWindows';
import { rotationTypeKey } from '../data/rotationTypes';
import { DEFAULT_RANKING_FILTERS, RANKING_ELEMENTS, RANKING_DMG_CATEGORIES } from '../components/rankings/RankingFilterToolbar';
import type { RankingFilters, RankingShow, RankingElement, RankingDmgCategory } from '../components/rankings/RankingFilterToolbar';

// A ranked rotation as listed in the index.
export type RankingEntry = RankingIndexEntry & {
  // Recalculated with these slots on their R0 weapon (useRankedList).
  r0Slots?: number[];
  variant?: ResultsFile;
};

// A rotation kept at the top of Rankings, as it was pinned.
export interface RankingPin { id: string; r0Slots: number[] }

/** Tells an entry's R0 variants apart. */
export const entryKey = ({ id, r0Slots = [] }: { id: string; r0Slots?: number[] }): string => (r0Slots.length > 0 ? `${id}#r0=${r0Slots.join('')}` : id);

// Entries with the same key compete; only the best is listed.
const GROUP_KEYS: Record<Exclude<RankingShow, 'all'>, (entry: RankingEntry) => string> = {
  // Same characters, slots and sequences.
  bestRotation: entry => entry.characters.map((character, i) => `${character}@S${entry.sequences[i] ?? 0}`).join('|'),
  // Same Main DPS.
  metaTeam: entry => entry.characters[0]
};

/** Filters, best-per-group dedupe, then DPS-descending sort. `tags`: characters the team must have. */
export function filterRankingEntries(
  entries: RankingEntry[],
  filters: RankingFilters,
  tags: string[],
  activeWindow: DpsWindowKey
): RankingEntry[] {
  const elementFilterActive = filters.elements.length < RANKING_ELEMENTS.length;
  const categoryFilterActive = filters.dmgCategories.length < RANKING_DMG_CATEGORIES.length;

  // Filter before the dedupe.
  let candidates = entries.filter(entry => {
    for (let i = 0; i < 3; i++) {
      const slotChar = entry.characters[i];
      // Sequence filters skip 4-stars.
      const rarity = slotChar ? DataLoader.characterDB[slotChar]?.rarity : undefined;
      if (rarity === 4) continue;
      const seq = entry.sequences[i] ?? 0;
      const range = filters.sequenceRanges[i];
      if (seq < range.min || seq > range.max) return false;
    }
    if (filters.rotationStyle !== 'any' && rotationTypeKey(entry.rotationType) !== filters.rotationStyle) return false;
    const issueTags = entry.tags ?? [];
    const group = issueTags.includes('legacy') ? 'legacy' : issueTags.includes('experimental') ? 'experimental' : 'clean';
    if (!filters.tagGroups.includes(group)) return false;
    if (!tags.every(tag => entry.characters.includes(tag))) return false;
    const { element, category } = entry.majority;
    if (elementFilterActive && (!element || !filters.elements.includes(element as RankingElement))) return false;
    if (categoryFilterActive && (!category || !filters.dmgCategories.includes(category as RankingDmgCategory))) return false;
    return true;
  });

  if (filters.show !== 'all') {
    const groupKey = GROUP_KEYS[filters.show];
    const bestByGroup = new Map<string, RankingEntry>();
    for (const entry of candidates) {
      const key = groupKey(entry);
      const existing = bestByGroup.get(key);
      const dps = entry.dpsStats[dpsFieldOf(activeWindow)] ?? 0;
      const existingDps = existing ? existing.dpsStats[dpsFieldOf(activeWindow)] ?? 0 : -Infinity;
      if (!existing || dps > existingDps) bestByGroup.set(key, entry);
    }
    candidates = Array.from(bestByGroup.values());
  }

  return candidates
    .slice()
    .sort((a, b) => (b.dpsStats[dpsFieldOf(activeWindow)] ?? 0) - (a.dpsStats[dpsFieldOf(activeWindow)] ?? 0));
}

interface RankingsState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  entries: RankingEntry[];
  error: string | null;
  // No-op if already loading or ready.
  load: () => Promise<void>;

  // Persisted.
  activeWindow: DpsWindowKey;
  searchTags: string[];
  pins: RankingPin[];
  filters: RankingFilters;
  setActiveWindow: (window: DpsWindowKey) => void;
  setSearchTags: (searchTags: string[]) => void;
  togglePin: (entry: RankingEntry) => void;
  // Default search, filters and window; pins stay.
  resetView: () => void;
  setFilters: (filters: RankingFilters) => void;

  // Persisted; reset to 1 on filter changes.
  page: number;
  pageSize: number;
  setPage: (page: number) => void;
  setPageSize: (pageSize: number) => void;

  // True once rehydrated.
  hasHydrated: boolean;
}

// Rankings entries plus persisted filter/paging state.
export const useRankingsStore = create<RankingsState>()(
  persist(
    (set, get) => ({
  status: 'idle',
  entries: [],
  error: null,
  activeWindow: 'twoMin',
  searchTags: [],
  pins: [],
  filters: DEFAULT_RANKING_FILTERS,
  setActiveWindow: (activeWindow) => set({ activeWindow }),
  setSearchTags: (searchTags) => set({ searchTags }),
  resetView: () => set({ searchTags: [], filters: DEFAULT_RANKING_FILTERS, activeWindow: 'twoMin', page: 1 }),
  togglePin: ({ id, r0Slots = [] }) => set(({ pins }) => {
    const key = entryKey({ id, r0Slots });
    const others = pins.filter(pin => entryKey(pin) !== key);
    return { pins: others.length < pins.length ? others : [...pins, { id, r0Slots }] };
  }),
  setFilters: (filters) => set({ filters }),

  page: 1,
  pageSize: 10,
  setPage: (page) => set({ page }),
  setPageSize: (pageSize) => set({ pageSize, page: 1 }),

  hasHydrated: false,

  load: async () => {
    // Reload if result files changed.
    if (await checkResultsFreshness()) set({ status: 'idle', entries: [] });

    if (get().status === 'loading' || get().status === 'ready') return;
    set({ status: 'loading', error: null, entries: [] });

    try {
      const index = await DataLoader.loadRankingIndex();
      const entries: RankingEntry[] = index;
      set({ entries });
      set({ status: 'ready' });
    } catch (err: any) {
      set({ status: 'error', error: err?.message || String(err) });
    }
  }
    }),
    {
      name: 'wuwa_rankings_ui_cache',
      storage: persistStorage(),
      partialize: (state) => ({
        activeWindow: state.activeWindow,
        searchTags: state.searchTags,
        pins: state.pins,
        filters: state.filters,
        page: state.page,
        pageSize: state.pageSize
      }),
      // Deep-merge filters so missing fields get defaults.
      merge: (persistedState, currentState) => {
        const persisted = (persistedState || {}) as Partial<RankingsState>;
        return {
          ...currentState,
          ...persisted,
          filters: {
            ...currentState.filters,
            ...(persisted.filters || {}),
            // Optimized was saved as unclassified.
            ...((persisted.filters?.rotationStyle as string) === 'unclassified' && { rotationStyle: 'optimized' as const })
          }
        };
      },
      // Deferred until the store exists.
      onRehydrateStorage: () => () => {
        queueMicrotask(() => useRankingsStore.setState({ hasHydrated: true }));
      }
    }
  )
);
