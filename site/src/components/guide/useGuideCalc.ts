// Character Guide calcs: one full calc for the selection, summaries for comparisons.
import { useEffect, useReducer, useRef, useState } from 'react';
import { runFullCalculation, runSubstatWorthCalculation, runSummaryCalculation, runTimings } from '../../workers/runFullCalculation';
import { CancelledError, holdPool } from '../../workers/calcWorkerClient';
import type { RotationSummary } from '../../types/results';
import { DataLoader } from '../../utils/DataLoader';
import { getTeamEntityRefs } from '../../utils/TeamUtils';
import { runWithRefittedEnergy } from '../../utils/energyBuild';
import { applyBuilderOverridesFor, buildBuilderPayload, overriddenEntities } from '../../workers/builderOverridePayload';
import type { RankingEntry } from '../../store/useRankingsStore';
import type { GuideJob, GuideEntry } from './guideModel';
import { depsOf, readDeps, changedDeps, loadGuideCache, saveGuideCache } from './guideCache';
import type { CachedFullRun, GuideDeps } from './guideCache';

// By GuideJob.key. Cleared on unmount.
const summaryCache = new Map<string, RotationSummary>();
const fullCache = new Map<string, CachedFullRun>();
const failedJobs = new Map<string, string>();
const inflight = new Map<string, Promise<void>>();
let wantedKeys = new Set<string>();
// Counts cache writes, so useGuideCache knows what's unsaved.
let cacheWrites = 0;

const putSummary = (key: string, summary: RotationSummary) => { summaryCache.set(key, summary); cacheWrites++; };
const putFull = (key: string, run: CachedFullRun) => { fullCache.set(key, run); cacheWrites++; };

// The ranked results, when the job is the ranked team and nothing on it is edited.
function savedSummaryOf({ entry, team, refit }: GuideJob): RotationSummary | null {
  if (!entry.saved || refit) return null;
  const isEdited = overriddenEntities(buildBuilderPayload(team).builderOverrides).length > 0
    || getTeamEntityRefs(team, { includeSystem: true, dedupe: true }).some(ref => DataLoader.isInWip(DataLoader.mechanicPath(ref.folder, ref.name)));
  return isEdited ? null : entry.saved;
}

// A job's summary without calculating: cached, else as ranked.
function knownSummary(job: GuideJob): RotationSummary | undefined {
  if (!summaryCache.has(job.key)) {
    const saved = savedSummaryOf(job);
    if (saved) putSummary(job.key, saved);
  }
  return summaryCache.get(job.key);
}

const errorMessage = (err: any): string => err?.message || String(err);
const SAVE_DEBOUNCE_MS = 1000;

function track(key: string, run: Promise<RotationSummary>): Promise<void> {
  const tracked = run
    .then(summary => putSummary(key, summary))
    .catch(err => { if (!(err instanceof CancelledError)) failedJobs.set(key, errorMessage(err)); })
    .finally(() => inflight.delete(key));
  inflight.set(key, tracked);
  return tracked;
}

function startSummary(job: GuideJob): Promise<void> {
  const existing = inflight.get(job.key);
  if (existing) return existing;
  const input = { ...job.entry.run, team: job.team };
  const isCancelled = () => !wantedKeys.has(job.key);
  return track(job.key, job.refit
    ? runWithRefittedEnergy(input, job.refit, isCancelled).then(({ results }) => results)
    : runSummaryCalculation(input, isCancelled));
}

export interface GuideSummaries {
  get: (key: string) => RotationSummary | undefined;
  error: (key: string) => string | undefined;
  pending: number;
  total: number;
}

export function useGuideSummaries(jobs: GuideJob[]): GuideSummaries {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const signature = jobs.map(j => j.key).join('\n');

  useEffect(() => {
    wantedKeys = new Set(jobs.map(j => j.key));
    let alive = true;
    for (const job of jobs) {
      if (knownSummary(job) || failedJobs.has(job.key)) continue;
      startSummary(job).then(() => { if (alive) bump(); });
    }
    // Show the ranked results found above.
    bump();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  useEffect(() => () => {
    wantedKeys = new Set();
    summaryCache.clear();
    fullCache.clear();
    failedJobs.clear();
  }, []);

  const uniqueKeys = new Set(jobs.map(j => j.key));
  let pending = 0;
  uniqueKeys.forEach(key => { if (!summaryCache.has(key) && !failedJobs.has(key)) pending++; });

  return {
    get: key => summaryCache.get(key),
    error: key => failedJobs.get(key),
    pending,
    total: uniqueKeys.size
  };
}

export interface GuideFullCalc {
  status: 'idle' | 'loading' | 'ready' | 'error';
  // The selection's DPS and contribution when known before its run finishes.
  preview: Pick<CachedFullRun, 'results' | 'team'> | null;
  // The selection's opener and loop timings, before its run finishes.
  timings: Pick<CachedFullRun, 'evaluatedRows' | 'loopStartIndex'> | null;
  // Last finished run, shown stale while the next runs.
  run: CachedFullRun | null;
  // Last run with substat worth, which comes after the rest.
  substatRun: CachedFullRun | null;
  error: string | null;
}

const IDLE: GuideFullCalc = { status: 'idle', preview: null, timings: null, run: null, substatRun: null, error: null };

const summaryOf = ({ results }: CachedFullRun): RotationSummary => ({ dpsStats: results.dpsStats, contribution: results.contribution });

async function calculateFull(job: GuideJob): Promise<CachedFullRun> {
  const release = holdPool();
  try {
    const input = { ...job.entry.run, team: job.team };
    const team = job.refit ? (await runWithRefittedEnergy(input, job.refit, undefined, true)).team : job.team;
    return { ...(await runFullCalculation({ ...input, team }, false)), team };
  } finally {
    release();
  }
}

// Call before useGuideSummaries so the summary batch reuses this run.
export function useGuideFullCalc(job: GuideJob | null): GuideFullCalc {
  const [state, setState] = useState<GuideFullCalc>(IDLE);
  const requestIdRef = useRef(0);
  const key = job?.key ?? null;

  useEffect(() => {
    if (!job) {
      setState(IDLE);
      return;
    }
    const requestId = ++requestIdRef.current;
    const isCurrent = () => requestIdRef.current === requestId;
    const show = (run: CachedFullRun) => {
      if (isCurrent()) setState(prev => ({ status: 'ready', preview: null, timings: null, run, substatRun: run.results.substatWorth ? run : prev.substatRun, error: null }));
    };
    const addSubstatWorth = async (run: CachedFullRun) => {
      if (run.results.substatWorth || !isCurrent()) return;
      const substatWorth = await runSubstatWorthCalculation({ ...job.entry.run, team: run.team }, () => !isCurrent());
      const complete = { ...run, results: { ...run.results, substatWorth } };
      putFull(job.key, complete);
      show(complete);
    };

    (async () => {
      let run = fullCache.get(job.key);
      if (run) {
        // Re-insert as most recently used.
        fullCache.delete(job.key);
        fullCache.set(job.key, run);
      } else {
        const known = knownSummary(job);
        setState(prev => ({
          ...prev, status: 'loading', error: null, timings: null,
          preview: known ? { results: { ...known, difficulty: undefined, substatWorth: null }, team: job.team } : null
        }));
        // Its errors show with the full run's.
        runTimings({ ...job.entry.run, team: job.team }, () => !isCurrent())
          .then(timings => { if (isCurrent()) setState(prev => (prev.status === 'loading' ? { ...prev, timings } : prev)); }, () => {});
        const full = calculateFull(job);
        if (!known && !inflight.has(job.key)) track(job.key, full.then(summaryOf));
        run = await full;
        putSummary(job.key, summaryOf(run));
        putFull(job.key, run);
      }
      show(run);
      await addSubstatWorth(run);
    })().catch(err => {
      if (isCurrent() && !(err instanceof CancelledError)) setState(prev => ({ ...prev, status: 'error', error: errorMessage(err) }));
    });
    return () => { requestIdRef.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return state;
}

// Restores saved results (false until done), then saves new ones, debounced.
// Stops saving once the underlying data changes.
export function useGuideCache(character: string, entries: GuideEntry[], jobs: GuideJob[]): boolean {
  const [ready, setReady] = useState(false);
  const jobsSeenRef = useRef(new Map<string, GuideJob>());
  const baselineRef = useRef<GuideDeps | null>(null);
  // cacheWrites at the last save.
  const savedWritesRef = useRef(0);
  const stoppedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chainRef = useRef<Promise<void>>(Promise.resolve());

  // Snapshot now; unmount clears the caches.
  const saveNow = () => {
    const snapshot = { summaries: Object.fromEntries(summaryCache), full: Object.fromEntries(fullCache), writes: cacheWrites };
    chainRef.current = chainRef.current.then(async () => {
      if (stoppedRef.current) return;
      const cached = [...jobsSeenRef.current.values()].filter(j => j.key in snapshot.summaries || j.key in snapshot.full);
      const { files, entities } = depsOf(entries, cached);
      const baseline = baselineRef.current;
      const current = await readDeps(
        [...new Set([...files, ...Object.keys(baseline?.files ?? {})])],
        [...new Set([...entities, ...Object.keys(baseline?.builderEdits ?? {})])]
      );
      const changed = baseline ? changedDeps(baseline, current) : [];
      if (changed.length > 0) {
        stoppedRef.current = true;
        console.info(`[guide cache] Not saving ${character}: changed since the results were calculated (${changed.join(', ')}).`);
        return;
      }
      baselineRef.current = current;
      await saveGuideCache(character, { deps: current, summaries: snapshot.summaries, full: snapshot.full });
      savedWritesRef.current = Math.max(savedWritesRef.current, snapshot.writes);
    }).catch(err => console.warn('[guide cache] Could not save the guide results.', err));
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      const record = await loadGuideCache(character);
      const atMount = depsOf(entries, jobs);
      const current = await readDeps(
        [...new Set([...atMount.files, ...Object.keys(record?.deps?.files ?? {})])],
        [...new Set([...atMount.entities, ...Object.keys(record?.deps?.builderEdits ?? {})])]
      );
      if (!alive) return;
      baselineRef.current = current;
      if (!record) return;
      const changed = record.deps ? changedDeps(record.deps, current) : ['unknown (old save format)'];
      if (changed.length > 0) {
        console.info(`[guide cache] Recalculating ${character}: changed since saved (${changed.join(', ')}).`);
        return;
      }
      Object.entries(record.summaries).forEach(([key, summary]) => summaryCache.set(key, summary));
      Object.entries(record.full).forEach(([key, run]) => fullCache.set(key, run));
    })()
      .catch(err => console.warn('[guide cache] Could not check the saved guide results.', err))
      .finally(() => {
        if (!alive) return;
        savedWritesRef.current = cacheWrites;
        setReady(true);
      });
    return () => {
      alive = false;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        saveNow();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    jobs.forEach(j => jobsSeenRef.current.set(j.key, j));
    if (!ready || stoppedRef.current || cacheWrites <= savedWritesRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      saveNow();
    }, SAVE_DEBOUNCE_MS);
  });

  return ready;
}

export interface GuideEntries {
  status: 'loading' | 'ready';
  entries: GuideEntry[];
}

// Loads every ranked run with this character, plus its mechanics. Failed entries are skipped.
export function useGuideEntries(entries: RankingEntry[], character: string): GuideEntries {
  const [state, setState] = useState<GuideEntries>({ status: 'loading', entries: [] });

  useEffect(() => {
    let alive = true;
    setState({ status: 'loading', entries: [] });
    const withUnit = entries.filter(e => e.characters.includes(character));
    const kit = DataLoader.loadMechanic('characters', character).then(() => applyBuilderOverridesFor([character]));
    const load = async (entry: RankingEntry): Promise<GuideEntry> => {
      const [run, ranked] = await Promise.all([DataLoader.loadRankedRun(entry), DataLoader.loadRankedResults(entry)]);
      const { dpsStats, contribution } = ranked.results;
      return { ...entry, run, team: run.team, saved: ranked.hash === entry.hash ? { dpsStats, contribution } : null };
    };
    Promise.all([Promise.allSettled(withUnit.map(load)), kit]).then(([results]) => {
      if (!alive) return;
      setState({ status: 'ready', entries: results.flatMap(result => (result.status === 'fulfilled' ? [result.value] : [])) });
    });
    return () => { alive = false; };
  }, [entries, character]);

  return state;
}
