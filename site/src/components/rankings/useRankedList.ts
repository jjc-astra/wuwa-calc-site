// Filtered Rankings entries, with R0 slots recalculated on their standard weapon.
import { useEffect, useMemo, useReducer } from 'react';
import { filterRankingEntries, entryKey } from '../../store/useRankingsStore';
import type { RankingEntry, RankingPin } from '../../store/useRankingsStore';
import type { RankingFilters } from './RankingFilterToolbar';
import { DataLoader } from '../../utils/DataLoader';
import { CHARACTER_DEFAULTS } from '../../data/db';
import { r0WeaponFor } from '../../store/useRosterStore';
import { runOnDefaultBuilds } from '../../utils/energyBuild';
import type { DpsWindowKey } from '../../types/results';

interface Variant { promise: Promise<void>; entry?: RankingEntry; failed?: boolean }

// By submitted entry, then entryKey. Reloading the rankings makes new entries, so old ones drop out.
const variantCache = new WeakMap<RankingEntry, Map<string, Variant>>();

async function calculateVariant(entry: RankingEntry, r0Slots: number[]): Promise<RankingEntry> {
  const [run, submitted] = await Promise.all([DataLoader.loadRankedRun(entry), DataLoader.loadRankedResults(entry)]);
  const onR0 = run.team.map((slot, i) => {
    const weapon = slot.character && r0Slots.includes(i) ? r0WeaponFor(slot.character, slot.mode) : undefined;
    return weapon ? { ...slot, weapon, rank: CHARACTER_DEFAULTS.rank } : slot;
  });
  // The other weapon can change the Energy Regen it needs.
  const { team, results: { dpsStats, contribution, issues } } = await runOnDefaultBuilds({ ...run, team: onR0 });
  return { ...entry, r0Slots, dpsStats, variant: { ...submitted, team, results: { dpsStats, contribution, issues } } };
}

function variantOf(entry: RankingEntry, r0Slots: number[]): Variant {
  let variants = variantCache.get(entry);
  if (!variants) variantCache.set(entry, variants = new Map());
  const key = entryKey({ id: entry.id, r0Slots });
  const existing = variants.get(key);
  if (existing) return existing;
  const created: Variant = { promise: Promise.resolve() };
  created.promise = calculateVariant(entry, r0Slots).then(
    result => { created.entry = result; },
    err => {
      created.failed = true;
      console.warn(`[rankings] Could not calculate ${key}.`, err);
    }
  );
  variants.set(key, created);
  return created;
}

// 5-star units in slots set to R0 (4-stars skip it, as with sequences).
const r0Units = (entry: RankingEntry, signatures: boolean[]) =>
  entry.characters
    .map((character, slot) => ({ character, slot }))
    .filter(({ character, slot }) => character && !signatures[slot] && DataLoader.characterDB[character]?.rarity !== 4);

export interface RankedList {
  // Best first.
  visible: RankingEntry[];
  pinned: RankingEntry[];
  // R0 runs still calculating.
  pending: number;
  // Units whose teams are hidden: no R0 weapon in their build.
  missingR0: string[];
}

const NO_PINS: RankingPin[] = [];

/** `tags`: characters the team must have. `pins` resolve regardless of filters. */
export function useRankedList(
  entries: RankingEntry[], filters: RankingFilters, tags: string[], activeWindow: DpsWindowKey, pins: RankingPin[] = NO_PINS
): RankedList {
  const [version, bump] = useReducer((n: number) => n + 1, 0);

  const { listed, pinnedRuns, missingR0 } = useMemo(() => {
    const missing = new Set<string>();
    const listed = filterRankingEntries(entries, { ...filters, show: 'all' }, tags, activeWindow).flatMap(entry => {
      const units = r0Units(entry, filters.signatures);
      const without = units.filter(({ character }) => !r0WeaponFor(character));
      without.forEach(({ character }) => missing.add(character));
      return without.length > 0 ? [] : [{ entry, r0Slots: units.map(({ slot }) => slot) }];
    });
    const pinnedRuns = pins.flatMap(({ id, r0Slots }) => {
      const entry = entries.find(e => e.id === id);
      return entry ? [{ entry, r0Slots }] : [];
    });
    return { listed, pinnedRuns, missingR0: [...missing].sort() };
  }, [entries, filters, tags, activeWindow, pins]);

  useEffect(() => {
    let alive = true;
    for (const { entry, r0Slots } of [...pinnedRuns, ...listed]) {
      if (r0Slots.length === 0) continue;
      const variant = variantOf(entry, r0Slots);
      if (!variant.entry && !variant.failed) variant.promise.then(() => { if (alive) bump(); });
    }
    return () => { alive = false; };
  }, [listed, pinnedRuns]);

  return useMemo(() => {
    let pending = 0;
    const resolve = (runs: typeof listed) => runs.flatMap(({ entry, r0Slots }) => {
      if (r0Slots.length === 0) return [entry];
      const variant = variantCache.get(entry)?.get(entryKey({ id: entry.id, r0Slots }));
      if (!variant?.entry && !variant?.failed) pending++;
      return variant?.entry ? [variant.entry] : [];
    });
    const pinned = resolve(pinnedRuns);
    const visible = filterRankingEntries(resolve(listed), filters, tags, activeWindow);
    return { visible, pinned, pending, missingR0 };
    // version: a variant finished.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed, pinnedRuns, missingR0, filters, tags, activeWindow, version]);
}
