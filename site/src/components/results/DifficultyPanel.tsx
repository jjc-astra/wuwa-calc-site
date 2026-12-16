// Difficulty rating, and how it moves over the rotation.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useResultsSource } from './ResultsSource';
import { colorForProvider } from './chartPalette';
import { useChartWidth } from './useChartWidth';
import { DifficultyStars } from '../common/DifficultyStars';
import { difficultyStars, starsOf } from '../../logic/difficulty';
import { DIFFICULTY, MAX_STARS, PRESS_STYLES, formatStars } from '../../data/difficulty';
import type { PressStyle } from '../../data/difficulty';
import type { DifficultyRun, RankedDifficulty } from '../../types/results';
import { formatSecondsAsClock } from '../../utils/Frames';
import { escapeHtml, tip, TooltipManager } from '../../utils/Common';

const DEFAULT_WIDTH = 440;
const HEIGHT = 144;
const PAD = { top: 34, right: 10, bottom: 20, left: 26 };
const TICK_SECONDS = [30, 60];
const MIN_TICK_GAP = 34;
// Half the peak label's width, to keep it on the chart.
const PEAK_LABEL_HALF = 14;
const PHASE_LABEL_Y = 10;
// Rough width of a label character, to drop labels that don't fit.
const LABEL_CHAR_WIDTH = 6.2;
const TOOLTIP_PRESSES = 3;
// Easy rotations keep at least this much headroom, so they don't look hard.
const MIN_TOP_STARS = 3;

// The run's parts, each with its end and the names to try above it, longest first.
const partsOf = ({ phases = [], seconds }: DifficultyRun): Array<{ start: number; end: number; isSubLoop: boolean; names: string[] }> =>
  phases.map(({ t, label, subLoop = 1 }, i) => ({
    start: t,
    end: phases[i + 1]?.t ?? seconds,
    isSubLoop: subLoop > 1,
    names: subLoop > 1 ? [`Sub-loop ${subLoop}`, `Sub ${subLoop}`] : [label, label.replace('Loop ', '').replace(' Loop', '')]
  }));

const phaseName = ({ phases = [] }: DifficultyRun, t: number): string => {
  const phase = phases.findLast(p => p.t <= t);
  return phase ? ` · ${phase.label}${phase.subLoop ? `, Sub-loop ${phase.subLoop}` : ''}` : '';
};

const unitAt = (field: DifficultyRun['field'], t: number): string => field.findLast(entry => entry.t <= t)?.unit ?? field[0]?.unit ?? '';

interface Point { t: number; real: number; stars: number }

function pointAt(points: Point[], t: number): Point {
  const next = points.findIndex(p => p.t >= t);
  if (next <= 0) return { ...points[next === 0 ? 0 : points.length - 1], t };
  const [a, b] = [points[next - 1], points[next]];
  const share = (t - a.t) / (b.t - a.t);
  return { t, real: a.real + share * (b.real - a.real), stars: a.stars + share * (b.stars - a.stars) };
}

// The line cut where the field changes hands.
const piecesOf = (points: Point[], { field, seconds }: DifficultyRun): Array<{ unit: string; points: Point[] }> =>
  field.map(({ t, unit }, i) => {
    const end = field[i + 1]?.t ?? seconds;
    return { unit, points: [pointAt(points, t), ...points.filter(p => p.t > t && p.t < end), pointAt(points, end)] };
  });

// The presses that count most in the window around `real`.
function hardestPresses({ presses }: DifficultyRun, real: number): Array<{ style: PressStyle; count: number }> {
  const counts = new Map<PressStyle, number>();
  presses.filter(p => Math.abs(p.real - real) <= DIFFICULTY.window / 2).forEach(p => counts.set(p.style, (counts.get(p.style) ?? 0) + 1));
  return [...counts].map(([style, count]) => ({ style, count }))
    .sort((a, b) => PRESS_STYLES[b.style].points * b.count - PRESS_STYLES[a.style].points * a.count)
    .slice(0, TOOLTIP_PRESSES);
}

const DifficultyChart: React.FC<{ run: DifficultyRun }> = ({ run }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const width = useChartWidth(svgRef, DEFAULT_WIDTH, true);
  const [hoverT, setHoverT] = useState<number | null>(null);
  const points = useMemo(() => run.line.map(({ t, real, score }) => ({ t, real, stars: starsOf(score) })), [run]);
  const pieces = useMemo(() => piecesOf(points, run), [points, run]);
  useEffect(() => () => TooltipManager.hide(), []);

  const topStars = Math.min(MAX_STARS, Math.max(MIN_TOP_STARS, Math.ceil(Math.max(...points.map(p => p.stars)))));
  const x = (t: number) => PAD.left + (t / run.seconds) * (width - PAD.left - PAD.right);
  const y = (stars: number) => PAD.top + (1 - stars / topStars) * (HEIGHT - PAD.top - PAD.bottom);
  const { start, end } = run.peakZone;
  const peakX = Math.min(width - PAD.right - PEAK_LABEL_HALF, Math.max(PAD.left + PEAK_LABEL_HALF, x((start + end) / 2)));
  const tickStep = TICK_SECONDS.find(step => x(step) - x(0) >= MIN_TICK_GAP) ?? TICK_SECONDS[TICK_SECONDS.length - 1];
  const ticks = Array.from({ length: Math.floor(run.seconds / tickStep) + 1 }, (_, i) => i * tickStep);

  const handleMove: React.PointerEventHandler<SVGSVGElement> = e => {
    const rect = e.currentTarget.getBoundingClientRect();
    const t = Math.min(run.seconds, Math.max(0, (((e.clientX - rect.left) * (width / rect.width) - PAD.left) / (width - PAD.left - PAD.right)) * run.seconds));
    const unit = unitAt(run.field, t);
    const { real, stars } = pointAt(points, t);
    setHoverT(t);
    TooltipManager.showAtPoint(e.clientX, e.clientY,
      `<div class="dmg-time-tooltip-time">${formatSecondsAsClock(t)}${phaseName(run, t)}</div>`
      + `<div class="dmg-time-tooltip-row"><span class="dmg-time-tooltip-key" style="background:${colorForProvider(unit)}"></span><span class="tooltip-val">${formatStars(stars)}</span> <span class="text-dim">${escapeHtml(unit)}</span></div>`
      + hardestPresses(run, real).map(({ style, count }) => `<div class="text-dim">${count}× ${PRESS_STYLES[style].label}</div>`).join(''));
  };
  const handleLeave = () => { setHoverT(null); TooltipManager.hide(); };

  return (
    <svg ref={svgRef} className="difficulty-chart" viewBox={`0 0 ${width} ${HEIGHT}`} onPointerMove={handleMove} onPointerLeave={handleLeave}>
      {Array.from({ length: topStars + 1 }, (_, stars) => (
        <g key={stars}>
          <line x1={PAD.left} x2={width - PAD.right} y1={y(stars)} y2={y(stars)} className="dmg-time-gridline" />
          <text x={PAD.left - 5} y={y(stars)} textAnchor="end" dominantBaseline="middle" className="dmg-time-axis-label">{stars}★</text>
        </g>
      ))}
      {ticks.map(t => (
        <text key={t} x={x(t)} y={HEIGHT - 5} textAnchor={t === 0 ? 'start' : x(t) > width - PAD.right - 14 ? 'end' : 'middle'} className="dmg-time-axis-label">{formatSecondsAsClock(t)}</text>
      ))}
      <rect x={x(start)} width={Math.max(2, x(end) - x(start))} y={PAD.top} height={HEIGHT - PAD.top - PAD.bottom} className="difficulty-peak-zone" />
      <text x={peakX} y={PAD.top - 7} textAnchor="middle" className="difficulty-peak-label">Peak</text>
      {partsOf(run).map(({ start: from, end: to, isSubLoop, names }) => {
        const name = names.find(text => text.length * LABEL_CHAR_WIDTH < x(to) - x(from));
        return (
          <g key={from}>
            {from > 0 && <line x1={x(from)} x2={x(from)} y1={PHASE_LABEL_Y - 8} y2={HEIGHT - PAD.bottom} className={`difficulty-split ${isSubLoop ? 'is-sub-loop' : ''}`} />}
            {name && <text x={x((from + to) / 2)} y={PHASE_LABEL_Y} textAnchor="middle" className="dmg-time-axis-label">{name}</text>}
          </g>
        );
      })}
      {pieces.map((piece, i) => (
        <polyline key={i} points={piece.points.map(p => `${x(p.t).toFixed(1)},${y(p.stars).toFixed(1)}`).join(' ')} className="dmg-time-line" fill="none" stroke={colorForProvider(piece.unit)} />
      ))}
      {hoverT !== null && <line x1={x(hoverT)} x2={x(hoverT)} y1={PAD.top} y2={HEIGHT - PAD.bottom} className="dmg-time-crosshair" />}
    </svg>
  );
};

/** `ranked`: the ranked rotation's rating, shown until the run is in; its DPS lost to slower reactions always counts. */
export const DifficultyPanel: React.FC<{ ranked?: RankedDifficulty }> = ({ ranked }) => {
  const { results, isStale } = useResultsSource();
  const run = results?.difficulty;
  const reactionLoss = ranked?.reactionLoss;
  const rating = run ? difficultyStars(run, reactionLoss) : ranked;
  if (!rating) return null;
  const { stars, peak } = rating;

  return (
    <div className={`results-card ${isStale ? 'is-stale' : ''}`}>
      <div className="results-card-header">
        <span {...tip('How hard the buttons are to press and how fast they come, in real time: cutscenes count as a breather. The graph shows game time, like the timeline.')}>Difficulty</span>
      </div>
      <div className="difficulty-panel">
        <div className="difficulty-summary">
          <span className="difficulty-value">{stars.toFixed(1)}</span>
          <DifficultyStars stars={stars} />
          <span {...tip(`Average of the hardest ${DIFFICULTY.peakShare * 100}%`)}>Peak {formatStars(peak)}</span>
          {reactionLoss !== undefined && (
            <span className="text-dim" {...tip('2-minute DPS lost when every timed press comes late')}>
              {reactionLoss >= 0.001 ? `−${(reactionLoss * 100).toFixed(1)}% DPS if late` : 'No DPS lost if late'}
            </span>
          )}
        </div>
        {run ? <DifficultyChart run={run} /> : <div className="difficulty-chart results-empty">Calculating...</div>}
      </div>
    </div>
  );
};
