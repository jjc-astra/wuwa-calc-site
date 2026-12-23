// The unit's own moves in the selected rotation, by Opener and Loop.
import React, { useMemo, useState } from 'react';
import { AvatarIcon } from '../common/AvatarIcon';
import { SegmentedToggle } from '../common/SegmentedToggle';
import { describeInput } from '../timeline/timelineLayout';
import { loopSplitStarts, rowGameEnd, splitLoopSegments, usedTiming } from '../../logic/rotationRows';
import { formatFramesAsSeconds, formatSeconds, toFrames } from '../../utils/Frames';
import { tip } from '../../utils/Common';
import { IMAGE_FOLDERS } from '../../data/db';
import { DEFAULT_BREAKDOWN_WINDOW } from '../../data/dpsWindows';
import type { DpsWindowKey } from '../../types/results';
import { useResultsSource } from '../results/ResultsSource';

type MoveListItem =
  | { kind: 'move'; row: any; count: number; frames: number }
  // Teammates on field in between.
  | { kind: 'away'; units: string[]; frames: number }
  | { kind: 'subLoop'; label: string };

/** The unit's moves in order, repeats merged, with a gap wherever teammates are on field. */
function moveListOf(rows: any[], unit: string): MoveListItem[] {
  const items: MoveListItem[] = [];
  let awayFrom = 0;
  rows.forEach(row => {
    const last = items[items.length - 1];
    if (row.unit !== unit) {
      if (last?.kind === 'away') {
        if (!last.units.includes(row.unit)) last.units.push(row.unit);
        last.frames = Math.max(last.frames, rowGameEnd(row) - awayFrom);
      } else {
        awayFrom = row.gameTimeStart;
        items.push({ kind: 'away', units: [row.unit], frames: rowGameEnd(row) - awayFrom });
      }
    } else if (last?.kind === 'move' && last.row.action === row.action && usedTiming(last.row) === usedTiming(row)) {
      last.count++;
      last.frames += row.gameTimePassed;
    } else {
      items.push({ kind: 'move', row, count: 1, frames: row.gameTimePassed });
    }
  });
  return items;
}

const signatureOf = (items: MoveListItem[]): string =>
  JSON.stringify(items.map(item => (item.kind === 'move' ? [item.row.action, usedTiming(item.row), item.count] : item.kind)));

/** The loop's moves. Sub-loops the unit plays the same way are listed once. */
function loopMoveList(rows: any[], unit: string, mainDps: string): MoveListItem[] {
  const starts = [0, ...loopSplitStarts(rows, mainDps)];
  const distinct = new Map<string, { items: MoveListItem[]; numbers: number[] }>();
  starts.forEach((start, i) => {
    const items = moveListOf(rows.slice(start, starts[i + 1]), unit);
    const signature = signatureOf(items);
    const same = distinct.get(signature);
    if (same) same.numbers.push(i + 1);
    else distinct.set(signature, { items, numbers: [i + 1] });
  });
  const parts = [...distinct.values()];
  if (parts.length === 1) return parts[0].items;
  return parts.flatMap(({ items, numbers }): MoveListItem[] =>
    [{ kind: 'subLoop', label: `Sub-loop${numbers.length > 1 ? 's' : ''} ${numbers.join(', ')}` }, ...items]);
}

// Game time: 0 while the game is frozen.
const seconds = (frames: number) => (frames > 0 ? formatFramesAsSeconds(toFrames(frames)) : '—');

type Section = 'opener' | 'loop' | 'ending';
const SECTION_LABELS: Record<Section, string> = { opener: 'Opener', loop: 'Loop', ending: 'Ending' };

// Rotation Time's window for each.
const SECTION_WINDOWS: Partial<Record<Section, DpsWindowKey>> = { opener: 'opener', loop: DEFAULT_BREAKDOWN_WINDOW };

interface MoveListPanelProps {
  unit: string;
  // Its normal Outros split the loop.
  mainDps: string;
  evaluatedRows: any[];
  loopStartIndex: number;
  isStale: boolean;
}

export const MoveListPanel: React.FC<MoveListPanelProps> = ({ unit, mainDps, evaluatedRows, loopStartIndex, isStale }) => {
  const [picked, setPicked] = useState<Section>('opener');
  const sections = useMemo(() => {
    const hasUnit = (row: any) => !!row?.unit;
    const openerLength = evaluatedRows.slice(0, loopStartIndex).filter(hasUnit).length;
    const { openerRows, loopTemplate, endingRows } = splitLoopSegments(evaluatedRows.filter(hasUnit), openerLength, true);
    return { opener: moveListOf(openerRows, unit), loop: loopMoveList(loopTemplate, unit, mainDps), ending: moveListOf(endingRows, unit) };
  }, [evaluatedRows, loopStartIndex, unit, mainDps]);
  const shown = (Object.keys(SECTION_LABELS) as Section[]).filter(key => sections[key].length > 0);
  const section = shown.includes(picked) ? picked : shown[0];
  const { results, isStale: isTimeStale } = useResultsSource();
  const timeWindow = SECTION_WINDOWS[section];
  const fieldTime = timeWindow && results?.contribution[timeWindow].fieldTime?.[unit];

  return (
    <div className={`results-card guide-moves ${isStale ? 'is-stale' : ''}`}>
      <div className="results-card-header">
        <span>{unit} Move List</span>
        <div className="results-card-header-controls">
          {!!fieldTime && (
            <span className={`guide-moves-total ${isTimeStale ? 'is-stale' : ''}`} {...tip(`${unit}'s time on field${section === 'loop' ? ' in an average loop' : ''}`)}>
              {formatSeconds(fieldTime)}
            </span>
          )}
          <SegmentedToggle
            ariaLabel="Part of the rotation"
            value={section}
            onChange={setPicked}
            options={shown.map(value => ({ value, label: SECTION_LABELS[value] }))}
          />
        </div>
      </div>
      <div className="guide-cmp-table">
        <div className="guide-cmp-head caps-label"><span>Move</span><span>Input</span><span>Timing</span><span {...tip('Game time before the next move, without freezes')}>Time</span></div>
        {(sections[section] ?? []).map((item, i) => (item.kind === 'subLoop' ? (
          <div key={i} className="guide-cmp-subheading guide-moves-sub-loop caps-label">{item.label}</div>
        ) : item.kind === 'away' ? (
          <div key={i} className="guide-moves-gap" {...tip(`On field: ${item.units.join(', ')}`)}>
            {item.units.map(name => <AvatarIcon key={name} name={name} folder={IMAGE_FOLDERS.CHARACTERS} className="avatar-sm" />)}
            Swapped out {seconds(item.frames)}
          </div>
        ) : (
          <div key={i} className="guide-cmp-row">
            <span className="guide-cmp-label">
              <span className="guide-cmp-label-text">{item.row.moveName}</span>
              {item.count > 1 && <span className="guide-moves-count">×{item.count}</span>}
            </span>
            <span className="text-dim">{describeInput(item.row)}</span>
            <span>{usedTiming(item.row) !== 'Full' && <span className="guide-cmp-tag caps-tag pill-badge">{usedTiming(item.row)}</span>}</span>
            <span className="guide-moves-time">{seconds(item.frames)}</span>
          </div>
        )))}
      </div>
    </div>
  );
};
