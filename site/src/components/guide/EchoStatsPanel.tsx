// A unit's summed substats, main stats, echo sets, and required Energy Regen.
import React from 'react';
import { CommonUtils } from '../../utils/Common';
import { DataLoader } from '../../utils/DataLoader';
import { SLOT_SET_FIELDS } from '../../utils/TeamUtils';
import { IMAGE_FOLDERS, STAT_DB, formatStatValue } from '../../data/db';
import { AvatarIcon } from '../common/AvatarIcon';
import { useResultsSource } from '../results/ResultsSource';
import type { TeamSlot } from '../../types';

const formatPct = (v: number) => `${v.toFixed(1)}%`;

interface EchoStatsPanelProps {
  slot: TeamSlot;
}

export const EchoStatsPanel: React.FC<EchoStatsPanelProps> = ({ slot }) => {
  const totals: Record<string, number> = {};
  slot.echoes.forEach(echo => echo.substats.forEach(sub => {
    const value = parseFloat(String(sub.value));
    if (!isNaN(value)) totals[sub.name] = (totals[sub.name] || 0) + value;
  }));
  const substats = Object.keys(STAT_DB).filter(stat => totals[stat] > 0);
  const pieceCounts = DataLoader.resolveSetPieceCounts(slot);
  const sets = SLOT_SET_FIELDS.map(field => ({ name: slot[field], pieces: pieceCounts[field] })).filter(set => set.pieces > 0);
  const { results, isStale } = useResultsSource();
  const energy = results?.energyRequirements?.[slot.character];

  return (
    <div className="results-card guide-echo-stats">
      <div className="results-card-header">
        <span>Echo Stats</span>
        {energy && (
          <div className={`results-card-header-controls guide-echo-er ${isStale ? 'is-stale' : ''}`}>
            <span className="caps-label">Required ER</span>
            <span className="guide-echo-er-value">
              {energy.required === null ? '—' : formatPct(energy.required)}
            </span>
          </div>
        )}
      </div>
      <div className="guide-echo-body">
        <div className="guide-echo-rows">
          <div className="guide-echo-row">
            <span className="guide-echo-row-label caps-label">Substats</span>
            <div className="guide-echo-chips">
              {substats.map(stat => (
                <span key={stat} className="guide-echo-chip">
                  <span className="guide-echo-chip-label caps-tag">{stat}</span>
                  <span className="guide-echo-chip-value">{formatStatValue(stat, CommonUtils.trimNumber(totals[stat], 1))}</span>
                </span>
              ))}
            </div>
          </div>
          <div className="guide-echo-row">
            <span className="guide-echo-row-label caps-label">Main Stats<span className="guide-echo-row-sub">{slot.layout.replace(/ /g, '')}</span></span>
            <div className="guide-echo-chips">
              {slot.echoes.map((echo, i) => (
                <span key={i} className="guide-echo-chip">
                  <span className="guide-echo-chip-value">{echo.mainStat}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
        <div className="guide-echo-sets">
          {sets.map(({ name, pieces }) => (
            <span key={name} className="guide-echo-set">
              <AvatarIcon name={name} folder={IMAGE_FOLDERS.ECHO_SETS} className="avatar-sm" />
              <span>{name}</span>
              <span className="guide-echo-set-pieces">{pieces}pc</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};
