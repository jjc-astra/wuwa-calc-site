import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { persistStorage } from '../utils/safeLocalStorage';
import { DataLoader, hasFreeSequences } from '../utils/DataLoader';
import { checkResultsFreshness } from '../utils/dataFreshness';
import type { RankingIndexEntry, ResultsFile } from '../types/results';
import { DIFFICULTY_TAB, windowOfTab } from '../data/rankingTabs';
import type { RankingTab } from '../data/rankingTabs';
import { MAX_STARS } from '../data/difficulty';
import { dpsFieldOf } from '../data/dpsWindows';
import { rotationTypeKey } from '../data/rotationTypes';
import { ROLE_LABELS } from '../data/rankingRoles';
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

/** A searched character, and the slot they must fill (null: any). */
export interface RankingSearchTag { character: string; slot: number | null }

/** Whether the team has every tagged character, each in the slot asked for. */
export const matchesTags = (entry: RankingEntry, tags: RankingSearchTag[]): boolean =>
  tags.every(({ character, slot }) => (slot === null ? entry.characters.includes(character) : entry.characters[slot] === character));

/** The roles (team slots) a tagged character fills in teams that fit the other tags, plus the one picked. */
export function rolesOf({ character, slot }: RankingSearchTag, entries: RankingEntry[], tags: RankingSearchTag[]): number[] {
  const others = tags.filter(tag => tag.character !== character);
  const fitting = entries.filter(entry => matchesTags(entry, others));
  return ROLE_LABELS.map((_, i) => i).filter(i => i === slot || fitting.some(entry => entry.characters[i] === character));
}

/** Tells an entry's R0 variants apart. */
export const entryKey = ({ id, r0Slots = [] }: { id: string; r0Slots?: number[] }): string => (r0Slots.length > 0 ? `${id}#r0=${r0Slots.join('')}` : id);

// Entries with the same key compete; only the best is listed.
const GROUP_KEYS: Record<Exclude<RankingShow, 'all'>, (entry: RankingEntry) => string> = {
  // Same characters, slots and sequences.
  bestRotation: entry => entry.characters.map((character, i) => `${character}@S${entry.sequences[i] ?? 0}`).join('|'),
  // Same Main DPS.
  metaTeam: entry => entry.characters[0]
};

/** Filters, best-per-group dedupe, then the tab's value, highest first. `tags`: see matchesTags. */
export function filterRankingEntries(
  entries: RankingEntry[],
  filters: RankingFilters,
  tags: RankingSearchTag[],
  activeTab: RankingTab
): RankingEntry[] {
  const dpsOf = (entry: RankingEntry) => entry.dpsStats[dpsFieldOf(windowOfTab(activeTab))] ?? 0;
  const starsOf = (entry: RankingEntry) => entry.difficulty?.stars ?? -1;
  const { min, max } = filters.difficulty;
  const difficultyFilterActive = min > 0 || max < MAX_STARS;
  const elementFilterActive = filters.elements.length < RANKING_ELEMENTS.length;
  const categoryFilterActive = filters.dmgCategories.length < RANKING_DMG_CATEGORIES.length;

  // Filter before the dedupe.
  let candidates = entries.filter(entry => {
    for (let i = 0; i < 3; i++) {
      const slotChar = entry.characters[i];
      // Sequence filters skip 4-stars and Rover, whose sequences are free.
      if (slotChar && hasFreeSequences(slotChar)) continue;
      const seq = entry.sequences[i] ?? 0;
      const range = filters.sequenceRanges[i];
      if (seq < range.min || seq > range.max) return false;
    }
    if (filters.rotationStyle !== 'any' && rotationTypeKey(entry.rotationType) !== filters.rotationStyle) return false;
    if (difficultyFilterActive && !(starsOf(entry) >= min && starsOf(entry) <= max)) return false;
    const issueTags = entry.tags ?? [];
    const group = issueTags.includes('legacy') ? 'legacy' : issueTags.includes('experimental') ? 'experimental' : 'clean';
    if (!filters.tagGroups.includes(group)) return false;
    if (!matchesTags(entry, tags)) return false;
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
      if (!existing || dpsOf(entry) > dpsOf(existing)) bestByGroup.set(key, entry);
    }
    candidates = Array.from(bestByGroup.values());
  }

  return candidates
    .slice()
    .sort((a, b) => (activeTab === DIFFICULTY_TAB ? starsOf(b) - starsOf(a) : 0) || dpsOf(b) - dpsOf(a));
}

interface RankingsState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  entries: RankingEntry[];
  error: string | null;
  // No-op if already loading or ready.
  load: () => Promise<void>;

  // Persisted.
  activeTab: RankingTab;
  searchTags: RankingSearchTag[];
  pins: RankingPin[];
  // One line per row.
  condensed: boolean;
  filters: RankingFilters;
  setActiveTab: (tab: RankingTab) => void;
  setSearchTags: (searchTags: RankingSearchTag[]) => void;
  togglePin: (entry: RankingEntry) => void;
  // Also sets that view's usual rows per page.
  setCondensed: (condensed: boolean) => void;
  // Default search, filters and window; pins and row size stay.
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

/** Usual rows per page for a row size. */
export const usualPageSize = (condensed: boolean): number => (condensed ? 20 : 10);

// Rankings entries plus persisted filter/paging state.
export const useRankingsStore = create<RankingsState>()(
  persist(
    (set, get) => ({
  status: 'idle',
  entries: [],
  error: null,
  activeTab: 'twoMin',
  searchTags: [],
  pins: [],
  condensed: false,
  filters: DEFAULT_RANKING_FILTERS,
  setActiveTab: (activeTab) => set({ activeTab }),
  setSearchTags: (searchTags) => set({ searchTags }),
  resetView: () => set({ searchTags: [], filters: DEFAULT_RANKING_FILTERS, activeTab: 'twoMin', page: 1 }),
  togglePin: ({ id, r0Slots = [] }) => set(({ pins }) => {
    const key = entryKey({ id, r0Slots });
    const others = pins.filter(pin => entryKey(pin) !== key);
    return { pins: others.length < pins.length ? others : [...pins, { id, r0Slots }] };
  }),
  setCondensed: (condensed) => {
    if (condensed !== get().condensed) set({ condensed, pageSize: usualPageSize(condensed), page: 1 });
  },
  setFilters: (filters) => set({ filters }),

  page: 1,
  pageSize: usualPageSize(false),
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
        activeTab: state.activeTab,
        searchTags: state.searchTags,
        pins: state.pins,
        condensed: state.condensed,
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
          // Saved as plain names before they had a slot.
          searchTags: (persisted.searchTags ?? []).map((tag: RankingSearchTag | string) => (typeof tag === 'string' ? { character: tag, slot: null } : tag)),
          filters: {
            ...currentState.filters,
            ...(persisted.filters || {}),
            // Optimized was saved as unclassified, Quickswap was a style of its own, and Default was 'linear'.
            ...(['unclassified', 'quickswap'].includes(persisted.filters?.rotationStyle as string) && { rotationStyle: 'optimized' as const }),
            ...((persisted.filters?.rotationStyle as string) === 'linear' && { rotationStyle: 'default' as const })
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
