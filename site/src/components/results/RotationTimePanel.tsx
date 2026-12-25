import React, { useState } from 'react';
import { useResultsSource } from './ResultsSource';
import { DataLoader } from '../../utils/DataLoader';
import type { DpsWindowKey } from '../../types/results';
import { DEFAULT_BREAKDOWN_WINDOW, shownWindow } from '../../data/dpsWindows';
import { charThemeVars, tip } from '../../utils/Common';
import { formatSeconds } from '../../utils/Frames';
import { DpsWindowSelect } from './DpsWindowSelect';

// Window length, each unit's on-field time, and the waits.
export const RotationTimePanel: React.FC = () => {
  const { units, results, isStale } = useResultsSource();
  const [pickedWindow, setDpsType] = useState<DpsWindowKey>(DEFAULT_BREAKDOWN_WINDOW);
  const dpsType = shownWindow(pickedWindow, results?.dpsStats);
  const forWindow = results?.contribution[dpsType];

  return (
    <div className={`results-card ${isStale ? 'is-stale' : ''}`}>
      <div className="results-card-header">
        <span>Rotation Time</span>
        <DpsWindowSelect value={dpsType} onChange={setDpsType} />
      </div>
      <div className="rotation-time-list">
        <div className="rotation-time-row">
          <span className="dps-row-label caps-label">Total</span>
          <span className="dps-row-value">{formatSeconds(forWindow?.duration)}</span>
        </div>
        {units.map(unit => (
          <div
            key={unit}
            className="rotation-time-row is-unit"
            style={charThemeVars(DataLoader.characterDB[unit]) as React.CSSProperties}
          >
            <span className="dps-row-label caps-label">{unit}</span>
            <span className="dps-row-value">
              {formatSeconds(forWindow?.fieldTime?.[unit])}
            </span>
          </div>
        ))}
        {!!forWindow?.waitTime && (
          <div className="rotation-time-row" {...tip('Time between moves: cooldowns, resources, animation locks and reactions')}>
            <span className="dps-row-label caps-label">Waiting</span>
            <span className="dps-row-value">{formatSeconds(forWindow.waitTime)}</span>
          </div>
        )}
      </div>
    </div>
  );
};
