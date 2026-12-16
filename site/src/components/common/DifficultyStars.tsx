import React from 'react';
import { MAX_STARS } from '../../data/difficulty';

/** Five stars, filled to a fraction. */
export const DifficultyStars: React.FC<{ stars: number }> = ({ stars }) => (
  <span className="difficulty-stars" role="img" aria-label={`${stars.toFixed(1)} out of ${MAX_STARS} stars`}>
    {'★'.repeat(MAX_STARS)}
    <span className="difficulty-stars-fill" style={{ width: `${(stars / MAX_STARS) * 100}%` }}>{'★'.repeat(MAX_STARS)}</span>
  </span>
);
