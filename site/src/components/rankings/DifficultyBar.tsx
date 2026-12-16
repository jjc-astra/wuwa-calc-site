// A row's difficulty out of MAX_STARS, with its DPS for reference.
import React from 'react';
import { MAX_STARS, formatStars } from '../../data/difficulty';
import type { RankingEntry } from '../../store/useRankingsStore';

export const DifficultyBar: React.FC<{ difficulty: RankingEntry['difficulty']; dps: number }> = ({ difficulty, dps }) => (
  <div className="ranking-bar-track">
    <div className="ranking-bar-fill">
      {difficulty && <div className="ranking-bar-segment is-difficulty" style={{ width: `${(difficulty.stars / MAX_STARS) * 100}%` }} />}
    </div>
    <div className="ranking-bar-label">
      <span className="ranking-bar-dps-value">{difficulty ? formatStars(difficulty.stars) : 'Not rated'}</span>
      {difficulty && <span className="ranking-bar-dps-unit caps-tag">Peak {formatStars(difficulty.peak)}</span>}
    </div>
    <div className="ranking-bar-pct is-inside">{Math.round(dps).toLocaleString()} DPS</div>
  </div>
);
