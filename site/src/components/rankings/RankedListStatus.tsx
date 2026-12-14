import React from 'react';
import type { RankedList } from './useRankedList';

/** Why a ranked list may be short: R0 runs pending, or units without an R0 weapon. */
export const RankedListStatus: React.FC<{ list: RankedList; ready?: boolean }> = ({ list: { visible, pending, missingR0 }, ready = true }) => (
  <>
    {pending > 0 && <div className="ranking-list-note">Calculating {pending} R0 rotation{pending === 1 ? '' : 's'}...</div>}
    {missingR0.length > 0 && <div className="ranking-list-note">Hiding teams with {missingR0.join(', ')}: no R0 weapon set yet.</div>}
    {ready && visible.length === 0 && pending === 0 && <div className="results-empty">No rotations match these filters.</div>}
  </>
);
