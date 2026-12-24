// Expands Hold Repeat blocks for the engine and collapses results back.
import type { RotationRow, RotationRowFields } from './rotationRows';
import { DEFAULT_REPEAT_COUNT, REPEAT_FIELDS, pickFields, withoutRepeatFields } from './rotationRows';

export interface Block {
  startIdx: number;
  endIdx: number;
  count: number;
}

// False for dangling or reversed boundaries.
export function isValidBlock(b: Block): boolean {
  return b.startIdx !== -1 && b.endIdx !== -1 && b.endIdx >= b.startIdx;
}

export function findBlocks(rows: RotationRowFields[]): Map<string, Block> {
  const blocks = new Map<string, Block>();
  rows.forEach((r, i) => {
    if (r.repeatBlockStart) {
      const b = blocks.get(r.repeatBlockStart) || { startIdx: -1, endIdx: -1, count: DEFAULT_REPEAT_COUNT };
      b.startIdx = i;
      b.count = r.repeatCount || DEFAULT_REPEAT_COUNT;
      blocks.set(r.repeatBlockStart, b);
    }
    if (r.repeatBlockEnd) {
      const b = blocks.get(r.repeatBlockEnd) || { startIdx: -1, endIdx: -1, count: DEFAULT_REPEAT_COUNT };
      b.endIdx = i;
      blocks.set(r.repeatBlockEnd, b);
    }
  });
  return blocks;
}

// A block's place in the rows, with the settings its tags carry.
interface BlockSpan {
  startIdx: number;
  endIdx: number;
  groupId: string;
  repeatCount?: number;
  repeatFinalTiming?: string;
}

/** A block by its rows' ids, so it can be found again after rows shift. */
export interface RepeatBlock extends Omit<BlockSpan, 'startIdx' | 'endIdx'> {
  rowIds: string[];
}

export interface RepeatTagEdit {
  index: number;
  oldValues: Record<string, any>;
  newValues: Record<string, any>;
}

const overlaps = (a: BlockSpan, b: BlockSpan): boolean => a.startIdx <= b.endIdx && b.startIdx <= a.endIdx;

// The blocks the engine runs: valid ones, the earlier of any that overlap.
function blockSpans(rows: RotationRowFields[]): BlockSpan[] {
  const spans: BlockSpan[] = [];
  [...findBlocks(rows)]
    .filter(([, block]) => isValidBlock(block))
    .sort(([, a], [, b]) => a.startIdx - b.startIdx)
    .forEach(([groupId, { startIdx, endIdx }]) => {
      const span = { startIdx, endIdx, groupId, repeatCount: rows[startIdx].repeatCount, repeatFinalTiming: rows[endIdx].repeatFinalTiming };
      if (!spans.some(other => overlaps(other, span))) spans.push(span);
    });
  return spans;
}

// Edits that leave the rows with exactly these blocks' tags.
function tagEdits(rows: RotationRowFields[], spans: BlockSpan[]): RepeatTagEdit[] {
  const starts = new Map(spans.map(span => [span.startIdx, span]));
  const ends = new Map(spans.map(span => [span.endIdx, span]));
  return rows.flatMap((row, index) => {
    const oldValues = pickFields(row, REPEAT_FIELDS);
    const newValues: Record<string, any> = {
      repeatBlockStart: starts.get(index)?.groupId,
      repeatCount: starts.get(index)?.repeatCount,
      repeatBlockEnd: ends.get(index)?.groupId,
      repeatFinalTiming: ends.get(index)?.repeatFinalTiming
    };
    return REPEAT_FIELDS.some(field => oldValues[field] !== newValues[field]) ? [{ index, oldValues, newValues }] : [];
  });
}

export const repeatBlocksOf = (rows: RotationRow[]): RepeatBlock[] =>
  blockSpans(rows).map(({ startIdx, endIdx, ...block }) => ({ ...block, rowIds: rows.slice(startIdx, endIdx + 1).map(row => row.id) }));

/** Drops tags that don't form a block: a lone start or end, a reversed pair, or an overlap. */
export function cleanRepeatTags<T extends RotationRowFields>(rows: T[]): T[] {
  const edits = tagEdits(rows, blockSpans(rows));
  if (edits.length === 0) return rows;
  const cleaned = [...rows];
  edits.forEach(({ index, newValues }) => { cleaned[index] = { ...withoutRepeatFields(rows[index]), ...definedOnly(newValues) }; });
  return cleaned;
}

const definedOnly = (values: Record<string, any>): Record<string, any> =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

/** The block a row placed just above or below row `index` can join. A loop start must stay first in its block. */
export const joinableBlock = (rows: RotationRowFields[], index: number, side: 'above' | 'below', loopStartIndex: number): string | undefined =>
  side === 'below' ? rows[index]?.repeatBlockEnd : index !== loopStartIndex ? rows[index]?.repeatBlockStart : undefined;

/** The block with rows on both sides of the gap above row `index`. */
export const blockAround = (rows: RotationRowFields[], index: number): string | undefined =>
  blockSpans(rows).find(span => span.startIdx < index && index <= span.endIdx)?.groupId;

/** What an edit did, beyond shifting and removing rows. */
export interface RowChange {
  // Rows placed somewhere new. Between a block's rows they join it; at its edge only with joinGroupId.
  placedIds?: string[];
  joinGroupId?: string;
  // New blocks. They replace any block they overlap.
  added?: RepeatBlock[];
}

/** Tag edits that keep each block on the first and last of its rows after an edit. */
export function settleRepeatTags(before: RotationRow[], after: RotationRow[], { placedIds = [], joinGroupId, added = [] }: RowChange): RepeatTagEdit[] {
  const placed = new Set(placedIds);
  const indexOf = new Map(after.map((row, index) => [row.id, index]));
  const spans: BlockSpan[] = [];
  const addSpan = ({ rowIds, ...block }: RepeatBlock, anchors = rowIds) => {
    const indices = anchors.flatMap(id => indexOf.get(id) ?? []);
    if (indices.length === 0) return;
    let startIdx = Math.min(...indices);
    let endIdx = Math.max(...indices);
    if (block.groupId === joinGroupId) {
      while (placed.has(after[startIdx - 1]?.id)) startIdx--;
      while (placed.has(after[endIdx + 1]?.id)) endIdx++;
    }
    const span = { ...block, startIdx, endIdx };
    if (!spans.some(other => overlaps(other, span))) spans.push(span);
  };

  added.forEach(block => addSpan(block));
  const existing = repeatBlocksOf(before);
  const stayed = (block: RepeatBlock) => block.rowIds.filter(id => !placed.has(id) && indexOf.has(id));
  // A block moved whole gives way to the one it lands in.
  existing.filter(block => stayed(block).length > 0).forEach(block => addSpan(block, stayed(block)));
  existing.filter(block => stayed(block).length === 0).forEach(block => addSpan(block));
  return tagEdits(after, spans);
}

// `collapseMap[expandedIndex]`: the authored row index.
export function expandRepeatBlocks(rows: RotationRow[]): { expanded: RotationRow[]; collapseMap: number[] } {
  const blocks = findBlocks(rows);
  const blockByStart = new Map<number, Block>();
  blocks.forEach(b => {
    if (isValidBlock(b)) blockByStart.set(b.startIdx, b);
  });

  const expanded: RotationRow[] = [];
  const collapseMap: number[] = [];
  let i = 0;
  while (i < rows.length) {
    const block = blockByStart.get(i);
    if (block) {
      const endRow = rows[block.endIdx];
      for (let rep = 0; rep < block.count; rep++) {
        for (let j = block.startIdx; j <= block.endIdx; j++) {
          // Clones don't carry block flags.
          const clean = withoutRepeatFields(rows[j]);
          const isFinalRepEndRow = rep === block.count - 1 && j === block.endIdx;
          expanded.push(isFinalRepEndRow && endRow.repeatFinalTiming ? { ...clean, timing: endRow.repeatFinalTiming } : clean);
          collapseMap.push(j);
        }
      }
      i = block.endIdx + 1;
    } else {
      expanded.push(rows[i]);
      collapseMap.push(i);
      i++;
    }
  }
  return { expanded, collapseMap };
}

// Collapses repetitions: damage concatenated, start from the first, end state from the last.
export function collapseRepeatResults(evaluatedExpandedRows: RotationRow[], collapseMap: number[], originalRows: RotationRow[]): RotationRow[] {
  const repsByOriginalIndex = new Map<number, RotationRow[]>();
  evaluatedExpandedRows.forEach((r, i) => {
    const origIdx = collapseMap[i];
    if (!repsByOriginalIndex.has(origIdx)) repsByOriginalIndex.set(origIdx, []);
    repsByOriginalIndex.get(origIdx)!.push(r);
  });

  return originalRows.map((orig, idx) => {
    const reps = repsByOriginalIndex.get(idx);
    if (!reps) return orig;
    if (reps.length <= 1) {
      // Count 1: restore block flags and the authored timing.
      return orig.repeatBlockStart || orig.repeatBlockEnd
        ? { ...reps[0], timing: orig.timing, ...pickFields(orig, REPEAT_FIELDS) }
        : reps[0];
    }
    const first = reps[0];
    const last = reps[reps.length - 1];
    // Sum `*_Delta` trackers across repetitions.
    const deltaKeys = new Set<string>();
    reps.forEach(r => { if (r.trackers) Object.keys(r.trackers).forEach(k => { if (k.endsWith('_Delta')) deltaKeys.add(k); }); });
    const trackers = { ...(last.trackers || {}) };
    deltaKeys.forEach(k => {
      trackers[k] = reps.reduce((sum, r) => sum + (r.trackers?.[k] || 0), 0);
    });
    return {
      ...last,
      gameTimeStart: first.gameTimeStart,
      timeStart: first.timeStart,
      offset: first.offset,
      // Authored timing, not repeatFinalTiming.
      timing: orig.timing,
      damageInstances: reps.flatMap(r => r.damageInstances || []),
      errorMsgs: Array.from(new Set(reps.flatMap(r => r.errorMsgs || []))),
      warningMsgs: Array.from(new Set(reps.flatMap(r => r.warningMsgs || []))),
      trackers,
      ...pickFields(orig, REPEAT_FIELDS)
    };
  });
}
