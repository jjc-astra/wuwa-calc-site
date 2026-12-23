import React from 'react';
import { useResultsSource } from './ResultsSource';
import { DPS_WINDOWS } from '../../data/dpsWindows';
import { PinRotationControl } from './PinRotationControl';
import { tip } from '../../utils/Common';
import { colorForProvider } from './chartPalette';
import type { PanelResults } from '../../types/results';

const formatDps = (v: number) => Math.round(v).toLocaleString();
const formatDelta = (d: number) => `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}%`;

const ROWS = DPS_WINDOWS.map(window => ({ key: window.dpsField, label: window.label }));

// Minimum |delta| for a half-full bar.
const MIN_DELTA_SCALE = 1;

// One column per window, stacked by damage source, main DPS at the bottom.
const DpsColumns: React.FC<{ results: PanelResults; units: string[] }> = ({ results, units }) => {
  const columns = DPS_WINDOWS.map(({ key, label, dpsField }) => {
    const dps = results.dpsStats[dpsField];
    const slices = (results.contribution[key]?.team ?? []).filter(s => s.dmg > 0);
    const total = slices.reduce((sum, s) => sum + s.dmg, 0);
    const rank = (name: string) => (units.includes(name) ? units.indexOf(name) : units.length);
    const sources = dps === null ? [] : slices
      .map(s => ({ label: s.label, dps: (s.dmg / total) * dps, color: colorForProvider(s.label) }))
      .sort((a, b) => rank(a.label) - rank(b.label));
    return { key, label, dps, sources };
  });
  const maxDps = Math.max(1, ...columns.map(c => c.dps ?? 0));

  const tooltipOf = ({ label, dps, sources }: typeof columns[number]) =>
    `<div class="tooltip-val">${formatDps(dps ?? 0)}</div><div class="ranking-tooltip-unit-label caps-tag">${label} DPS</div>`
    + sources.map(s => `<div class="ranking-tooltip-row"><span class="ranking-tooltip-swatch" style="background:${s.color}"></span>`
      + `<span class="ranking-tooltip-label">${s.label}</span><span class="ranking-tooltip-value">${formatDps(s.dps)}</span></div>`).join('');

  return (
    <div className="dps-columns">
      {columns.map(column => (
        <div
          key={column.key}
          className={`dps-column ${column.key === 'twoMin' ? 'is-main' : ''}`}
          {...(column.dps === null ? {} : tip(tooltipOf(column)))}
        >
          <div className="dps-column-plot">
            <span className="dps-column-value">{column.dps === null ? 'N/A' : formatDps(column.dps)}</span>
            <div className="dps-column-bar" style={{ flexGrow: (column.dps ?? 0) / maxDps }}>
              {column.sources.map(s => (
                <span key={s.label} style={{ flexGrow: s.dps, background: s.color }} />
              ))}
            </div>
          </div>
          <span className="dps-column-label caps-label">{column.label}</span>
        </div>
      ))}
    </div>
  );
};

// Solo: stacked columns. Pinned: diverging bars from 0%.
export const DpsPanel: React.FC = () => {
  const { units, results, pinned, allowPin, isStale } = useResultsSource();

  if (!results) return null;
  const current = results.dpsStats;

  const rows = ROWS.map(row => {
    const value = current[row.key];
    const pinnedValue = pinned?.dpsStats[row.key];
    const delta = value !== null && pinnedValue ? ((value - pinnedValue) / pinnedValue) * 100 : null;
    return { ...row, value, pinnedValue, delta };
  });
  const deltaScale = Math.max(MIN_DELTA_SCALE, ...rows.map(r => Math.abs(r.delta ?? 0)));

  return (
    <div className={`results-card dps-card ${isStale ? 'is-stale' : ''}`}>
      <div className="results-card-header">
        <span>DPS</span>
        {allowPin && <PinRotationControl />}
      </div>

      {!pinned && <DpsColumns results={results} units={units} />}
      {pinned && <div className="dps-vs-label">vs {pinned.label}</div>}

      {pinned && <div className="dps-list is-compare">
        {rows.map(row => (
          <div
            key={row.key}
            className="dps-row"
            {...(row.value !== null && row.pinnedValue
              ? tip(`Current ${formatDps(row.value)} · Pinned ${formatDps(row.pinnedValue)}`)
              : {})}
          >
            <span className="dps-row-label caps-label">{row.label}</span>
            <span className="bar-track">
              {row.delta !== null && (
                <>
                  <span className="dps-zero-line" />
                  <span
                    className={`dps-delta-bar ${row.delta >= 0 ? 'is-up' : 'is-down'}`}
                    style={{ width: `${(Math.abs(row.delta) / deltaScale) * 50}%` }}
                  />
                </>
              )}
            </span>
            <span className="dps-row-value">{row.value === null ? 'N/A' : formatDps(row.value)}</span>
            <span className={`dps-row-delta ${row.delta === null ? '' : row.delta >= 0 ? 'is-up' : 'is-down'}`}>
              {row.delta === null ? '—' : formatDelta(row.delta)}
            </span>
          </div>
        ))}
      </div>}
    </div>
  );
};
