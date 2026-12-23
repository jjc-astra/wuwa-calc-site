// One-shot calc for saved rotations, matching useRotationStore.calculateDamage.
import { postToWorker, postToWorkerPool } from './calcWorkerClient';
import type { WorkerRequest } from './calcWorkerClient';
import { checkTeamFreshness } from '../utils/dataFreshness';
import { expandRepeatBlocks } from '../logic/RepeatBlocks';
import type { RotationRow } from '../store/useRotationStore';
import type { RotationResults, RotationSummary, CalcInput } from '../types/results';

export async function buildCalcRequest({ rotation, team, settings, enemy }: CalcInput): Promise<WorkerRequest> {
  await checkTeamFreshness(team);
  const { expanded } = expandRepeatBlocks(rotation as RotationRow[]);
  // The worker finds loopStartIndex itself.
  return {
    rows: expanded,
    team,
    options: { ...settings },
    enemy,
    endingRotationEnabled: settings.endingRotationEnabled,
    endRotationStartsEarlier: settings.endRotationStartsEarlier
  };
}

// Indices refer to the expanded rows. Without substat worth: runSubstatWorthCalculation fills it in later.
export async function runFullCalculation(input: CalcInput, substatWorth = true): Promise<{ results: RotationResults; evaluatedRows: any[]; loopStartIndex: number }> {
  const { result } = postToWorker('calculateDamage', { ...(await buildCalcRequest(input)), substatWorth });
  const { results, evaluatedRows, loopStartIndex } = await result;
  return { results, evaluatedRows, loopStartIndex };
}

/** Opener and loop move timings only, ahead of the pool's queue. */
export async function runTimings(input: CalcInput, isCancelled?: () => boolean): Promise<{ evaluatedRows: any[]; loopStartIndex: number }> {
  const { evaluatedRows, loopStartIndex } = await postToWorkerPool({ ...(await buildCalcRequest(input)), timingsOnly: true }, isCancelled, true);
  return { evaluatedRows, loopStartIndex };
}

// Substat worth only, on a pool lane.
export async function runSubstatWorthCalculation(input: CalcInput, isCancelled?: () => boolean): Promise<NonNullable<RotationResults['substatWorth']>> {
  const { substatWorth } = await postToWorkerPool({ ...(await buildCalcRequest(input)), substatWorthOnly: true }, isCancelled, true);
  return substatWorth;
}

// DPS + contribution only, on a pool lane. withIssues: also the run's errors and warnings. urgent: ahead of the queue.
export async function runSummaryCalculation(input: CalcInput, isCancelled?: () => boolean, withIssues = false, urgent = false): Promise<RotationSummary> {
  const { results } = await postToWorkerPool({ ...(await buildCalcRequest(input)), summaryOnly: true, withIssues }, isCancelled, urgent);
  return results;
}
