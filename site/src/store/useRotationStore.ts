import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { persistStorage } from '../utils/safeLocalStorage';
import { postToWorker } from '../workers/calcWorkerClient';
import type { WorkerRequest } from '../workers/calcWorkerClient';
import { buildBuilderPayload } from '../workers/builderOverridePayload';
import type { RotationResults } from '../types/results';
import { useRosterStore } from './useRosterStore';
import { checkTeamFreshness } from '../utils/dataFreshness';
import { expandRepeatBlocks, collapseRepeatResults, findBlocks, isValidBlock, repeatBlocksOf, cleanRepeatTags, settleRepeatTags, joinableBlock, blockAround } from '../logic/RepeatBlocks';
import type { RowChange } from '../logic/RepeatBlocks';
import { useRotationHistoryStore } from './useRotationHistoryStore';
import { DataLoader } from '../utils/DataLoader';
import { teamCharacters } from '../utils/TeamUtils';
import {
  HistoryManager,
  AddRowCommand,
  DeleteRowsCommand,
  EditValueCommand,
  EditFieldsCommand,
  MoveRowsCommand,
  SetLoopStartCommand,
  SetLoopEndCommand,
  SetRepeatBlockStartCommand,
  SetRepeatBlockEndCommand,
  SetEndingRotationFlagsCommand,
  CompositeCommand
} from '../systems/HistoryManager';
import type { Command, SerializedCommand, EndingRotationFlags } from '../systems/HistoryManager';
import {
  DEFAULT_REPEAT_COUNT, makeRow, makeBlankRow, pickFields, createGroupIdRemapper,
  withRemappedGroupIds, withoutRepeatFields, toClipboardRow, toSavedRow, toPersistedRow, loopEndIndexOf,
  loopTiming, endingPlacement, loopCycleBounds, firstLoopStartOf, loopSplitRowIndices, isMainDpsOutro
} from '../logic/rotationRows';
import type { RotationRow, RotationRowFields } from '../logic/rotationRows';
export type { RotationRow, RotationRowFields };
export { toClipboardRow, toSavedRow, toPersistedRow };

function repeatCrossesLoopBoundary(repStartRaw: number, repEndRaw: number, loopStart: number, loopEnd: number | null): boolean {
  const repStart = Math.min(repStartRaw, repEndRaw);
  const repEnd = Math.max(repStartRaw, repEndRaw);
  // Loop start is only safe exactly at the block's start.
  if (repStart < loopStart && repEnd >= loopStart) return true;
  // Loop end is never safe inside a block.
  if (loopEnd !== null && repStart <= loopEnd && repEnd >= loopEnd) return true;
  return false;
}

// True when a loop marker at `loopIndex` would break a repeat block.
function loopMarkerCrossesAnyRepeatBlock(rows: RotationRow[], loopIndex: number, role: 'start' | 'end'): boolean {
  for (const block of findBlocks(rows).values()) {
    if (!isValidBlock(block)) continue;
    if (role === 'start') {
      if (loopIndex > block.startIdx && loopIndex <= block.endIdx) return true;
    } else {
      if (loopIndex >= block.startIdx && loopIndex <= block.endIdx) return true;
    }
  }
  return false;
}

// Copies of `rows` to place: new row ids, new repeat blocks, no half-copied ones.
function copyRows(rows: RotationRowFields[]): RotationRow[] {
  const remapGroupId = createGroupIdRemapper();
  return cleanRepeatTags(rows).map(row => makeRow(withRemappedGroupIds(row, remapGroupId)));
}

interface RotationState {
  rows: RotationRow[];
  startEnergy: boolean;
  startConcerto: boolean;
  // Global preference (not saved in rotations): add reaction time to cuts. Rankings always use it.
  reactionTime: boolean;
  canUndo: boolean;
  canRedo: boolean;
  // Serialized undo/redo stacks, for persistence only.
  undoStackData: SerializedCommand[];
  redoStackData: SerializedCommand[];
  isStale: boolean;
  // Builder overrides as of the last Calculate press.
  builderOverridesSnapshot: string | null;
  selectedIndices: number[];
  clipboard: RotationRowFields[];
  loopStartIndex: number;
  loopStartIsOverride: boolean;
  loopErrors: string[];
  loopWarnings: string[];
  endingRotationEnabled: boolean;
  // Ending Rotation replaces the final loop rep instead of following it.
  endRotationStartsEarlier: boolean;
  // Calculate includes substat worth (off by default; slow).
  substatWorthEnabled: boolean;
  results: RotationResults | null;
  // The units `results` were calculated for (the roster may have changed since).
  resultsUnits: string[] | null;
  isCalculating: boolean;
  // Last calc's expanded rows, for the Timeline. Not persisted.
  timelineRows: any[];
  timelineLoopStartIndex: number | null;
  // Timeline open: recalculate also prices hits.
  timelineActive: boolean;

  setStartEnergy: (val: boolean) => void;
  setTimelineActive: (active: boolean) => void;
  setStartConcerto: (val: boolean) => void;
  setReactionTime: (val: boolean) => void;
  // Marks results stale if relevant Builder edits happened since the last Calculate.
  checkBuilderStaleness: () => void;
  setSelectedIndices: (indices: number[]) => void;

  addRow: (unit?: string, action?: string, index?: number) => void;
  deleteRows: (indices: number[]) => void;
  // joinGroupId: the repeat block to join when the rows land at its edge.
  moveRows: (indicesToMove: number[], targetIndex: number, joinGroupId?: string) => void;
  pasteRows: () => void;
  copySelectedRows: () => boolean;
  insertRowAboveSelection: () => boolean;
  insertRowBelowSelection: () => boolean;
  updateRowField: (index: number, field: string, value: any) => void;
  updateRowFields: (index: number, fields: Record<string, any>) => void;
  // Sets a row's unit (clears action); appends a blank row if it was the last. One undo step.
  setRowUnit: (index: number, newUnit: string) => void;
  setLoopStartOverride: (index: number) => void;
  resetLoopStart: () => void;
  setLoopEndOverride: (index: number) => void;
  resetLoopEnd: () => void;
  // true: split here; false: suppress auto split; undefined: auto.
  setLoopSplit: (index: number, value: boolean | undefined) => void;
  // On: the loop start becomes a one-time first loop and the next sub-loop the loop. Off: the reverse.
  setFirstLoop: (on: boolean) => void;
  // Wraps rows [startIndex, endIndex] in a new Hold Repeat block, replacing any it overlaps.
  addRepeatBlock: (startIndex: number, endIndex: number) => void;
  removeRepeatBlock: (groupId: string) => void;
  setRepeatCount: (groupId: string, count: number) => void;
  setRepeatFinalTiming: (groupId: string, timing: string | undefined) => void;
  setRepeatBlockStartIndex: (groupId: string, index: number) => void;
  setRepeatBlockEndIndex: (groupId: string, index: number) => void;
  // Enabling appends a copy of the sub-loop crossing 2 minutes (and the one before it with Extend); disabling removes it.
  setEndingRotationEnabled: (val: boolean) => void;
  // Swaps an untouched prefill to match.
  setEndRotationStartsEarlier: (val: boolean) => void;
  setSubstatWorthEnabled: (val: boolean) => void;

  // markStale: false keeps isStale unchanged.
  // includeDamage: also fill the DMG column.
  recalculate: (markStale?: boolean, includeDamage?: boolean) => Promise<void>;
  calculateDamage: () => Promise<void>;
  undo: () => void;
  redo: () => void;
  importRotation: (rows: RotationRowFields[], settings?: RotationSettingsInput) => void;
}

type RotationSettingsInput = { startEnergy?: boolean; startConcerto?: boolean } & Partial<EndingRotationFlags>;

const historyManager = new HistoryManager();

// Bumped by each row edit, so a calculation can tell its rows are outdated.
let rowsRevision = 0;

// Ending Rotation prefill: the sub-loop crossing 2 minutes, after the one before it with Extend Last Loop.
function endingPrefillRows(contentRows: RotationRow[], loopStart: number, extend: boolean): RotationRow[] {
  const openerRows = contentRows.slice(0, loopStart);
  const loopRows = contentRows.slice(loopStart);
  const mainDps = useRosterStore.getState().team[0]?.character;
  const bounds = loopCycleBounds(loopRows, mainDps);
  const starts = [0, ...bounds.slice(0, -1)];
  const { partialRows } = loopTiming(openerRows, loopRows).loopDuration > 0
    ? endingPlacement(openerRows, loopRows, mainDps, false)
    : { partialRows: 0 };
  const crossing = Math.max(0, starts.indexOf(partialRows));
  const cycles = extend ? [(crossing - 1 + starts.length) % starts.length, crossing] : [crossing];
  return cycles.flatMap(c => loopRows.slice(starts[c], bounds[c]));
}

interface RevivalContext {
  getRows: () => RotationRow[];
  setRows: (rows: RotationRow[]) => void;
  setFlags: (vals: EndingRotationFlags) => void;
  onComplete: () => void;
}

// Rebuilds a Command from its serialized form on rehydration.
function reviveCommand(data: SerializedCommand, ctx: RevivalContext): Command {
  switch (data.type) {
    case 'add':
      return new AddRowCommand(ctx.getRows, ctx.setRows, data.newRow, data.insertedIndex, ctx.onComplete);
    case 'delete':
      return new DeleteRowsCommand(ctx.getRows, ctx.setRows, data.deletedData, ctx.onComplete);
    case 'editValue':
      return new EditValueCommand(ctx.getRows, ctx.setRows, data.index, data.field, data.oldValue, data.newValue, ctx.onComplete);
    case 'editFields':
      return new EditFieldsCommand(ctx.getRows, ctx.setRows, data.index, data.oldValues, data.newValues, ctx.onComplete);
    case 'setLoopStart':
      return new SetLoopStartCommand(ctx.getRows, ctx.setRows, data.newIndex, data.prevIndex, ctx.onComplete);
    case 'setLoopEnd':
      return new SetLoopEndCommand(ctx.getRows, ctx.setRows, data.newIndex, data.prevIndex, ctx.onComplete);
    case 'setRepeatBlockStart':
      return new SetRepeatBlockStartCommand(ctx.getRows, ctx.setRows, data.groupId, data.newIndex, data.prevIndex, data.initialCount, ctx.onComplete);
    case 'setRepeatBlockEnd':
      return new SetRepeatBlockEndCommand(ctx.getRows, ctx.setRows, data.groupId, data.newIndex, data.prevIndex, ctx.onComplete);
    case 'move':
      return new MoveRowsCommand(ctx.getRows, ctx.setRows, data.indicesToMove, data.targetIndex, data.previousRowsSnapshot, ctx.onComplete);
    case 'endingRotationFlags':
      return new SetEndingRotationFlagsCommand(ctx.setFlags, data.oldValues, data.newValues);
    case 'composite':
      return new CompositeCommand(data.commands.map(c => reviveCommand(c, ctx)));
  }
}

// Latest request per type, so recalculate() can't invalidate calculateDamage().
const latestSeqByType: Record<'recalculate' | 'calculateDamage', number> = { recalculate: 0, calculateDamage: 0 };

// Rotation table, undo history, and last results.
export const useRotationStore = create<RotationState>()(
  persist(
    (set, get) => {
      historyManager.setOnChangeCallback((canUndo: boolean, canRedo: boolean) => {
        set({
          canUndo,
          canRedo,
          undoStackData: historyManager.serializeUndoStack(),
          redoStackData: historyManager.serializeRedoStack()
        });
      });

      const getRawRows = () => get().rows;
      const setRawRows = (rows: RotationRow[]) => {
        rowsRevision++;
        set({ rows });
      };

      // Coalesces same-tick recalculate() calls.
      let recalcScheduled = false;
      const triggerRecalc = () => {
        if (recalcScheduled) return;
        recalcScheduled = true;
        queueMicrotask(() => {
          recalcScheduled = false;
          get().recalculate();
        });
      };

      // Commands recalculate on completion unless `onComplete` is given.
      const cmd = {
        add: (row: RotationRow, index?: number) => new AddRowCommand(getRawRows, setRawRows, row, index, triggerRecalc),
        remove: (deletedData: { row: any; index: number }[], onComplete: () => void = triggerRecalc) =>
          new DeleteRowsCommand(getRawRows, setRawRows, deletedData, onComplete),
        editValue: (index: number, field: string, oldValue: any, newValue: any) =>
          new EditValueCommand(getRawRows, setRawRows, index, field, oldValue, newValue, triggerRecalc),
        editFields: (index: number, oldValues: Record<string, any>, newValues: Record<string, any>) =>
          new EditFieldsCommand(getRawRows, setRawRows, index, oldValues, newValues, triggerRecalc),
        setLoopStart: (newIndex: number | null, prevIndex: number | null) =>
          new SetLoopStartCommand(getRawRows, setRawRows, newIndex, prevIndex, triggerRecalc),
        setLoopEnd: (newIndex: number | null, prevIndex: number | null) =>
          new SetLoopEndCommand(getRawRows, setRawRows, newIndex, prevIndex, triggerRecalc),
        setRepeatStart: (groupId: string, newIndex: number | null, prevIndex: number | null, initialCount = DEFAULT_REPEAT_COUNT) =>
          new SetRepeatBlockStartCommand(getRawRows, setRawRows, groupId, newIndex, prevIndex, initialCount, triggerRecalc),
        setRepeatEnd: (groupId: string, newIndex: number | null, prevIndex: number | null) =>
          new SetRepeatBlockEndCommand(getRawRows, setRawRows, groupId, newIndex, prevIndex, triggerRecalc)
      };

      // Runs commands as one undo step.
      const runCommands = (commands: Command[]) => {
        if (commands.length === 0) return;
        historyManager.execute(commands.length === 1 ? commands[0] : new CompositeCommand(commands));
      };

      // runCommands for edits that add, remove or move rows: repeat blocks keep their rows.
      const runRowEdit = (commands: Command[], change: RowChange = {}) => {
        const before = get().rows;
        historyManager.execute(new CompositeCommand(commands, () =>
          settleRepeatTags(before, get().rows, change).map(e => cmd.editFields(e.index, e.oldValues, e.newValues))));
      };

      // Inserts rows at `index` with any repeat blocks they hold.
      const insertCopies = (copies: RotationRow[], index: number) => ({
        commands: copies.map((row, i) => cmd.add(withoutRepeatFields(row), index + i)),
        added: repeatBlocksOf(copies)
      });

      // Inserts a row beside row `at`, in its repeat block if any.
      const insertBeside = (at: number, side: 'above' | 'below') => {
        const { rows, loopStartIndex } = get();
        const row = makeRow({ unit: rows[at]?.unit || '', action: '', timing: 'Auto' });
        runRowEdit([cmd.add(row, side === 'below' ? at + 1 : at)], { placedIds: [row.id], joinGroupId: joinableBlock(rows, at, side, loopStartIndex) });
      };

      const clearSelectionAndRecalc = () => {
        set({ selectedIndices: [] });
        triggerRecalc();
      };

      // One worker round trip. Null on failure or when superseded.
      const runWorkerCalc = async (
        type: 'recalculate' | 'calculateDamage',
        extra: (collapseMap: number[]) => Partial<WorkerRequest>
      ) => {
        const team = useRosterStore.getState().team;
        const enemy = useRosterStore.getState().enemy;
        const { startEnergy, startConcerto, reactionTime, rows, endingRotationEnabled, endRotationStartsEarlier } = get();
        const revision = rowsRevision;
        const options = { startEnergy, startConcerto, reactionTime };

        // Evict stale mechanics and refresh manifests.
        await checkTeamFreshness(team);

        // The engine runs expanded rows; results fold back via collapseMap.
        const { expanded, collapseMap } = expandRepeatBlocks(rows);

        set({ isCalculating: true });
        const { seq, result, builderOverrides } = postToWorker(type, {
          rows: expanded, team, options, enemy, endingRotationEnabled, endRotationStartsEarlier, ...extra(collapseMap)
        });
        latestSeqByType[type] = seq;
        let data: any;
        try {
          data = await result;
        } catch (err) {
          console.error(`[useRotationStore] ${type} failed`, err);
          if (seq === latestSeqByType[type]) set({ isCalculating: false });
          return null;
        }
        if (seq !== latestSeqByType[type]) return null;

        const evaluatedRows = collapseRepeatResults(data.evaluatedRows, collapseMap, rows);
        evaluatedRows.forEach((row: any, i: number) => {
          if (!row.id) row.id = rows[i]?.id || crypto.randomUUID();
        });
        return {
          data, evaluatedRows, collapseMap, rows, team, options, endingRotationEnabled, endRotationStartsEarlier, builderOverrides,
          rowsEdited: revision !== rowsRevision
        };
      };

      // Where a block's dragged tag lands: it stops at the next block.
      const clampRepeatTag = (groupId: string, index: number, role: 'start' | 'end'): number => {
        const blocks = findBlocks(get().rows);
        const own = blocks.get(groupId);
        const others = [...blocks.values()].filter(block => block !== own && isValidBlock(block));
        if (!own) return index;
        return role === 'start'
          ? Math.max(index, ...others.filter(b => b.endIdx < own.startIdx).map(b => b.endIdx + 1))
          : Math.min(index, ...others.filter(b => b.startIdx > own.endIdx).map(b => b.startIdx - 1));
      };

      const repeatBlockCrossesCurrentLoop = (startIndex: number, endIndex: number): boolean =>
        repeatCrossesLoopBoundary(startIndex, endIndex, get().loopStartIndex, SetLoopEndCommand.findPrevIndex(get().rows));

      return {
        rows: [makeBlankRow()],
        startEnergy: true,
        startConcerto: false,
        reactionTime: true,
        canUndo: false,
        canRedo: false,
        undoStackData: [],
        redoStackData: [],
        isStale: false,
        builderOverridesSnapshot: null,
        selectedIndices: [],
        clipboard: [],
        loopStartIndex: 0,
        loopStartIsOverride: false,
        loopErrors: [],
        loopWarnings: [],
        endingRotationEnabled: false,
        endRotationStartsEarlier: false,
        substatWorthEnabled: false,
        results: null,
        resultsUnits: null,
        isCalculating: false,
        timelineRows: [],
        timelineLoopStartIndex: null,
        timelineActive: false,

        setTimelineActive: (active: boolean) => {
          if (get().timelineActive === active) return;
          set({ timelineActive: active });
          // Hit dots need priced hits.
          if (active) get().recalculate(false, true);
        },

        setStartEnergy: (val: boolean) => {
          set({ startEnergy: val });
          get().recalculate();
        },
        setStartConcerto: (val: boolean) => {
          set({ startConcerto: val });
          get().recalculate();
        },
        setReactionTime: (val: boolean) => {
          set({ reactionTime: val });
          get().recalculate();
        },
        setSubstatWorthEnabled: (val: boolean) => set({ substatWorthEnabled: val }),
        checkBuilderStaleness: () => {
          const { results, isStale, builderOverridesSnapshot } = get();
          if (!results || isStale) return;
          const team = useRosterStore.getState().team;
          const currentSnapshot = JSON.stringify(buildBuilderPayload(team).builderOverrides);
          if (currentSnapshot !== builderOverridesSnapshot) set({ isStale: true });
        },
        setSelectedIndices: (indices: number[]) => set({ selectedIndices: indices }),

        addRow: (unit: string = '', action: string = '', index?: number) => {
          const row = makeRow({ unit, action, timing: 'Auto' });
          runRowEdit([cmd.add(row, index)], { placedIds: [row.id] });
        },

        copySelectedRows: () => {
          const { rows, selectedIndices } = get();
          const lastIndex = rows.length - 1;
          const validIndices = selectedIndices.filter(i => i !== lastIndex);
          const selectedRows = rows.filter((_, i) => validIndices.includes(i));
          if (selectedRows.length === 0) return false;
          set({ clipboard: cleanRepeatTags(selectedRows.map(toClipboardRow)), selectedIndices: [] });
          return true;
        },

        insertRowAboveSelection: () => {
          const { selectedIndices } = get();
          if (selectedIndices.length === 0) return false;
          insertBeside(selectedIndices[0], 'above');
          set({ selectedIndices: selectedIndices.map(i => i + 1) });
          return true;
        },

        insertRowBelowSelection: () => {
          const { selectedIndices } = get();
          if (selectedIndices.length === 0) return false;
          insertBeside(selectedIndices[selectedIndices.length - 1], 'below');
          return true;
        },

        deleteRows: (indices: number[]) => {
          runRowEdit([cmd.remove(DeleteRowsCommand.computeDeletedData(get().rows, indices), clearSelectionAndRecalc)]);
        },

        moveRows: (indicesToMove: number[], targetIndex: number, joinGroupId?: string) => {
          const rows = get().rows;
          // Authored fields only; keeps the persisted undo stack small.
          const previousRowsSnapshot = rows.map(r => ({ id: r.id, ...toPersistedRow(r) }));
          const move = new MoveRowsCommand(getRawRows, setRawRows, indicesToMove, targetIndex, previousRowsSnapshot, (newIndices?: number[]) => {
            set({ selectedIndices: newIndices || [] });
            triggerRecalc();
          });
          runRowEdit([move], {
            placedIds: indicesToMove.flatMap(i => rows[i]?.id ?? []),
            joinGroupId: joinGroupId ?? blockAround(rows, targetIndex)
          });
        },

        // Overwrites selected rows 1:1, inserts extras, deletes leftovers. Overwritten rows stay in their repeat block.
        // No selection: inserts before the trailing blank row.
        pasteRows: () => {
          const state = get();
          const clipboard = state.clipboard;
          if (clipboard.length === 0) return;
          const rows = state.rows;
          const selectedIndices = [...state.selectedIndices].filter(i => i !== rows.length - 1).sort((a, b) => a - b);
          const hasSelection = selectedIndices.length > 0;
          const startIndex = hasSelection ? selectedIndices[0] : Math.max(0, rows.length - 1);
          const maxEdits = hasSelection ? Math.min(clipboard.length, selectedIndices.length) : 0;

          // An overwritten row keeps its id.
          const pasted = copyRows(clipboard).map((row, i) => (i < maxEdits ? { ...row, id: rows[selectedIndices[i]].id } : row));

          const commands: Command[] = [];

          for (let i = 0; i < maxEdits; i++) {
            const rowIdx = selectedIndices[i];
            const data = pasted[i];
            const existing = rows[rowIdx];
            (['unit', 'action', 'timing', 'inputChoice'] as const).forEach(field => {
              if (existing[field] !== data[field]) {
                commands.push(cmd.editValue(rowIdx, field, existing[field], data[field]));
              }
            });
          }

          const extras = pasted.slice(maxEdits);
          commands.push(...insertCopies(extras, startIndex + maxEdits).commands);

          if (hasSelection && selectedIndices.length > maxEdits) {
            const rowsToDelete = selectedIndices.slice(maxEdits);
            commands.push(cmd.remove(DeleteRowsCommand.computeDeletedData(rows, rowsToDelete), clearSelectionAndRecalc));
          }

          if (commands.length === 0 && repeatBlocksOf(pasted).length === 0) return;
          runRowEdit(commands, {
            placedIds: extras.map(row => row.id),
            joinGroupId: hasSelection ? rows[selectedIndices[maxEdits - 1]].repeatBlockEnd : undefined,
            added: repeatBlocksOf(pasted)
          });
        },

        updateRowField: (index: number, field: string, value: any) => {
          const row = get().rows[index];
          const oldValue = row?.[field];
          if (oldValue === value) return;
          const commands: Command[] = [cmd.editValue(index, field, oldValue, value)];
          // An input pick indexes the old move's bindings.
          if (field === 'action' && row?.inputChoice !== undefined) commands.push(cmd.editValue(index, 'inputChoice', row.inputChoice, undefined));

          // Carry the unit forward to the next row.
          if (field === 'action' && value && row?.unit) {
            const nextRow = get().rows[index + 1];
            const moveData = DataLoader.mechanicsDB[value];
            const isOutro = !!moveData?.castTypes?.includes('Outro');
            if (nextRow && !nextRow.unit && !nextRow.action && !isOutro) {
              commands.push(cmd.editValue(index + 1, 'unit', nextRow.unit, row.unit));
              if (index + 1 === get().rows.length - 1) commands.push(cmd.add(makeBlankRow()));
            }
          }

          runCommands(commands);
        },

        updateRowFields: (index: number, fields: Record<string, any>) => {
          const row = get().rows[index];
          if (!row) return;
          const oldValues: Record<string, any> = {};
          let changed = false;
          Object.keys(fields).forEach(key => {
            oldValues[key] = row[key];
            if (row[key] !== fields[key]) changed = true;
          });
          if (!changed) return;
          historyManager.execute(cmd.editFields(index, oldValues, fields));
        },

        setRowUnit: (index: number, newUnit: string) => {
          const row = get().rows[index];
          if (!row) return;

          const oldValues: Record<string, any> = {};
          const newValues: Record<string, any> = {};
          if (row.unit !== newUnit) { oldValues.unit = row.unit; newValues.unit = newUnit; }
          if (row.action !== '') { oldValues.action = row.action; newValues.action = ''; }

          const commands: Command[] = [];
          if (Object.keys(newValues).length > 0) commands.push(cmd.editFields(index, oldValues, newValues));
          if (newUnit && index === get().rows.length - 1) commands.push(cmd.add(makeBlankRow()));
          runCommands(commands);
        },

        setLoopStartOverride: (index: number) => {
          const row = get().rows[index];
          if (!row || !row.unit || row.loopStartOverride === true) return;
          if (loopMarkerCrossesAnyRepeatBlock(get().rows, index, 'start')) return;
          historyManager.execute(cmd.setLoopStart(index, SetLoopStartCommand.findPrevIndex(get().rows)));
        },

        resetLoopStart: () => {
          const prevIndex = SetLoopStartCommand.findPrevIndex(get().rows);
          if (prevIndex === null) return;
          historyManager.execute(cmd.setLoopStart(null, prevIndex));
        },

        setLoopEndOverride: (index: number) => {
          const row = get().rows[index];
          if (!row || !row.unit || row.loopEndOverride === true) return;
          if (loopMarkerCrossesAnyRepeatBlock(get().rows, index, 'end')) return;
          historyManager.execute(cmd.setLoopEnd(index, SetLoopEndCommand.findPrevIndex(get().rows)));
        },

        setLoopSplit: (index: number, value: boolean | undefined) => {
          get().updateRowField(index, 'loopSplit', value);
        },

        setFirstLoop: (on: boolean) => {
          const { rows, loopStartIndex, endingRotationEnabled } = get();
          const mainDps = useRosterStore.getState().team[0]?.character;
          const firstIndex = firstLoopStartOf(rows, loopStartIndex);
          const loopRow = rows[loopStartIndex];
          const prevOverride = SetLoopStartCommand.findPrevIndex(rows);
          if (on === (firstIndex !== -1)) return;
          if (on) {
            const nextLoop = loopSplitRowIndices(rows, loopStartIndex, endingRotationEnabled, mainDps)[0];
            if (nextLoop === undefined || loopMarkerCrossesAnyRepeatBlock(rows, nextLoop, 'start')) return;
            runCommands([cmd.editValue(loopStartIndex, 'loopSplit', loopRow.loopSplit, true), cmd.setLoopStart(nextLoop, prevOverride)]);
            return;
          }
          // The loop stays on as a sub-loop, split by hand where that isn't automatic.
          const autoSplits = loopRow?.loopSplit !== false && isMainDpsOutro(rows[loopStartIndex - 1], mainDps);
          runCommands([
            ...(loopRow?.unit && loopRow.loopSplit !== true && !autoSplits ? [cmd.editValue(loopStartIndex, 'loopSplit', loopRow.loopSplit, true)] : []),
            cmd.editValue(firstIndex, 'loopSplit', true, undefined),
            cmd.setLoopStart(firstIndex, prevOverride)
          ]);
        },

        addRepeatBlock: (startIndex: number, endIndex: number) => {
          const rows = get().rows;
          if (!rows[startIndex]?.unit || !rows[endIndex]?.unit || endIndex < startIndex) return;
          if (repeatBlockCrossesCurrentLoop(startIndex, endIndex)) return;
          const rowIds = rows.slice(startIndex, endIndex + 1).map(row => row.id);
          runRowEdit([], { added: [{ groupId: crypto.randomUUID(), rowIds, repeatCount: DEFAULT_REPEAT_COUNT }] });
        },

        removeRepeatBlock: (groupId: string) => {
          const rows = get().rows;
          const startIdx = SetRepeatBlockStartCommand.findIndexForGroup(rows, groupId);
          const endIdx = SetRepeatBlockEndCommand.findIndexForGroup(rows, groupId);
          const commands: Command[] = [];
          // Undo brings back the count and final timing too.
          const clearFields = (index: number, fields: readonly string[]) =>
            cmd.editFields(index, pickFields(rows[index], fields), pickFields(makeBlankRow(), fields));
          if (startIdx !== null) commands.push(clearFields(startIdx, ['repeatBlockStart', 'repeatCount']));
          if (endIdx !== null) commands.push(clearFields(endIdx, ['repeatBlockEnd', 'repeatFinalTiming']));
          runCommands(commands);
        },

        setRepeatCount: (groupId: string, count: number) => {
          const rows = get().rows;
          const idx = SetRepeatBlockStartCommand.findIndexForGroup(rows, groupId);
          if (idx === null) return;
          const clamped = Math.max(1, Math.floor(count) || 1);
          if (rows[idx].repeatCount === clamped) return;
          historyManager.execute(cmd.editValue(idx, 'repeatCount', rows[idx].repeatCount ?? DEFAULT_REPEAT_COUNT, clamped));
        },

        setRepeatFinalTiming: (groupId: string, timing: string | undefined) => {
          const rows = get().rows;
          const idx = SetRepeatBlockEndCommand.findIndexForGroup(rows, groupId);
          if (idx === null) return;
          if (rows[idx].repeatFinalTiming === timing) return;
          historyManager.execute(cmd.editValue(idx, 'repeatFinalTiming', rows[idx].repeatFinalTiming, timing));
        },

        setRepeatBlockStartIndex: (groupId: string, targetIndex: number) => {
          const rows = get().rows;
          const index = clampRepeatTag(groupId, targetIndex, 'start');
          if (!rows[index]?.unit) return;
          const prevIndex = SetRepeatBlockStartCommand.findIndexForGroup(rows, groupId);
          if (prevIndex === index) return;
          const endIdx = SetRepeatBlockEndCommand.findIndexForGroup(rows, groupId);
          if (endIdx !== null) {
            if (index > endIdx) return;
            if (repeatBlockCrossesCurrentLoop(index, endIdx)) return;
          }
          historyManager.execute(cmd.setRepeatStart(groupId, index, prevIndex));
        },

        setRepeatBlockEndIndex: (groupId: string, targetIndex: number) => {
          const rows = get().rows;
          const index = clampRepeatTag(groupId, targetIndex, 'end');
          if (!rows[index]?.unit) return;
          const prevIndex = SetRepeatBlockEndCommand.findIndexForGroup(rows, groupId);
          if (prevIndex === index) return;
          const startIdx = SetRepeatBlockStartCommand.findIndexForGroup(rows, groupId);
          if (startIdx !== null) {
            if (index < startIdx) return;
            if (repeatBlockCrossesCurrentLoop(startIdx, index)) return;
          }
          historyManager.execute(cmd.setRepeatEnd(groupId, index, prevIndex));
        },

        // Removes the Ending Rotation tag and its appended rows.
        resetLoopEnd: () => {
          const { rows, endingRotationEnabled, endRotationStartsEarlier } = get();
          const endIdx = loopEndIndexOf(rows);
          const flagCommand = new SetEndingRotationFlagsCommand(
            vals => set(vals),
            { endingRotationEnabled, endRotationStartsEarlier },
            { endingRotationEnabled: false, endRotationStartsEarlier: false }
          );

          if (endIdx === -1) {
            historyManager.execute(flagCommand);
            return;
          }

          const lastIdx = rows.length - 1;
          const toDelete: number[] = [];
          for (let i = endIdx + 1; i <= lastIdx; i++) {
            if (i === lastIdx && !rows[i].unit) continue;
            toDelete.push(i);
          }

          const commands: Command[] = [];
          if (toDelete.length > 0) commands.push(cmd.remove(DeleteRowsCommand.computeDeletedData(rows, toDelete)));
          commands.push(cmd.setLoopEnd(null, endIdx), flagCommand);
          runRowEdit(commands);
        },

        setEndingRotationEnabled: (val: boolean) => {
          if (!val) {
            get().resetLoopEnd();
            return;
          }

          const rows = get().rows;
          if (loopEndIndexOf(rows) !== -1) {
            set({ endingRotationEnabled: true });
            return;
          }

          const lastContentIdx = rows.reduce((last, r, i) => (r.unit ? i : last), -1);
          if (lastContentIdx === -1) {
            set({ endingRotationEnabled: true });
            return;
          }

          const prefill = endingPrefillRows(rows.slice(0, lastContentIdx + 1), get().loopStartIndex, get().endRotationStartsEarlier);
          const { commands, added } = insertCopies(copyRows(prefill.map(toClipboardRow)), lastContentIdx + 1);
          runRowEdit([cmd.setLoopEnd(lastContentIdx, null), ...commands], { added });
          set({ endingRotationEnabled: true });
        },

        // An untouched prefill is swapped for the new one: Extend adds the sub-loop before the end loop.
        setEndRotationStartsEarlier: (val: boolean) => {
          const { rows, endingRotationEnabled, endRotationStartsEarlier, loopStartIndex } = get();
          if (!endingRotationEnabled || val === endRotationStartsEarlier) return;
          const flagCommand = new SetEndingRotationFlagsCommand(
            vals => { set(vals); triggerRecalc(); },
            { endingRotationEnabled, endRotationStartsEarlier },
            { endingRotationEnabled, endRotationStartsEarlier: val }
          );
          const endIdx = loopEndIndexOf(rows);
          if (endIdx === -1) {
            historyManager.execute(flagCommand);
            return;
          }

          const loopRows = rows.slice(0, endIdx + 1);
          const endingIndices = rows.flatMap((r, i) => (i > endIdx && r.unit ? [i] : []));
          const sameMoves = (a: RotationRow[], b: RotationRow[]) =>
            a.length === b.length && a.every((r, i) => r.unit === b[i].unit && r.action === b[i].action);
          if (!sameMoves(endingIndices.map(i => rows[i]), endingPrefillRows(loopRows, loopStartIndex, endRotationStartsEarlier))) {
            historyManager.execute(flagCommand);
            return;
          }

          const commands: Command[] = [];
          if (endingIndices.length > 0) commands.push(cmd.remove(DeleteRowsCommand.computeDeletedData(rows, endingIndices)));
          const prefill = insertCopies(copyRows(endingPrefillRows(loopRows, loopStartIndex, val).map(toClipboardRow)), endIdx + 1);
          commands.push(...prefill.commands, flagCommand);
          runRowEdit(commands, { added: prefill.added });
        },

        // Timings and gauges only; no damage.
        recalculate: async (markStale: boolean = true, includeDamage: boolean = false) => {
          const run = await runWorkerCalc('recalculate', collapseMap => ({ includeDamage: includeDamage || get().timelineActive, collapseMap }));
          // Edited meanwhile: the edit's own recalculate follows.
          if (!run || run.rowsEdited) return;
          const { data, evaluatedRows, collapseMap } = run;

          // Keep existing damageInstances by row id.
          const existingDamageMap = new Map(get().rows.filter(r => r.id).map(r => [r.id, r.damageInstances]));
          evaluatedRows.forEach((row: any) => {
            row.damageInstances = (row.damageInstances && row.damageInstances.length > 0)
              ? row.damageInstances
              : (existingDamageMap.get(row.id) || []);
          });

          set({
            rows: evaluatedRows,
            timelineRows: data.evaluatedRows,
            timelineLoopStartIndex: data.loopStartIndex,
            isStale: markStale ? true : get().isStale,
            loopStartIndex: collapseMap[data.loopStartIndex] ?? data.loopStartIndex,
            loopStartIsOverride: data.loopStartIsOverride,
            loopErrors: data.loopErrors,
            loopWarnings: data.loopWarnings,
            isCalculating: false
          });
        },

        // Full damage calculation (Calculate button).
        calculateDamage: async () => {
          const { loopStartIndex } = get();
          const run = await runWorkerCalc('calculateDamage', collapseMap => {
            // Map loopStartIndex onto the expanded rows.
            const expandedLoopStartIndex = collapseMap.indexOf(loopStartIndex);
            return {
              loopStartIndex: expandedLoopStartIndex === -1 ? loopStartIndex : expandedLoopStartIndex,
              substatWorth: get().substatWorthEnabled
            };
          });
          if (!run) return;
          const { data, evaluatedRows, rows, team, options, endingRotationEnabled, endRotationStartsEarlier, builderOverrides, rowsEdited } = run;

          set({
            // Rows edited meanwhile stay, with these results out of date.
            ...(!rowsEdited && { rows: evaluatedRows, timelineRows: data.evaluatedRows, timelineLoopStartIndex: data.loopStartIndex }),
            isStale: rowsEdited,
            results: data.results,
            resultsUnits: teamCharacters(team),
            isCalculating: false,
            builderOverridesSnapshot: JSON.stringify(builderOverrides)
          });

          useRotationHistoryStore.getState().addEntry({
            team,
            rotation: rows.map(toSavedRow),
            settings: { ...options, endingRotationEnabled, endRotationStartsEarlier },
            results: data.results,
            enemy: { ...useRosterStore.getState().enemy }
          });
        },

        undo: () => {
          historyManager.undo();
        },

        redo: () => {
          historyManager.redo();
        },

        importRotation: (rows: RotationRowFields[], settings?: RotationSettingsInput) => {
          historyManager.clear();
          rowsRevision++;
          const idedRows: RotationRow[] = cleanRepeatTags(rows).map(r => ({ ...r, id: crypto.randomUUID() }));
          const trailingEmpty = makeBlankRow();
          const withTrailingRow = idedRows.length > 0 && idedRows[idedRows.length - 1].unit
            ? [...idedRows, trailingEmpty]
            : (idedRows.length > 0 ? idedRows : [trailingEmpty]);
          set({
            rows: withTrailingRow,
            startEnergy: settings?.startEnergy ?? get().startEnergy,
            startConcerto: settings?.startConcerto ?? get().startConcerto,
            endingRotationEnabled: settings?.endingRotationEnabled ?? get().endingRotationEnabled,
            endRotationStartsEarlier: settings?.endRotationStartsEarlier ?? get().endRotationStartsEarlier,
            selectedIndices: []
          });
          get().recalculate();
        }
      };
    },
    {
      name: 'wuwa_calc_rotation_cache',
      storage: persistStorage(),
      partialize: (state) => ({
        rows: state.rows.map(toPersistedRow),
        startEnergy: state.startEnergy,
        startConcerto: state.startConcerto,
        reactionTime: state.reactionTime,
        endingRotationEnabled: state.endingRotationEnabled,
        endRotationStartsEarlier: state.endRotationStartsEarlier,
        substatWorthEnabled: state.substatWorthEnabled,
        results: state.results,
        resultsUnits: state.resultsUnits,
        isStale: state.isStale,
        builderOverridesSnapshot: state.builderOverridesSnapshot,
        loopStartIndex: state.loopStartIndex,
        loopStartIsOverride: state.loopStartIsOverride,
        loopErrors: state.loopErrors,
        loopWarnings: state.loopWarnings,
        clipboard: state.clipboard,
        undoStackData: state.undoStackData,
        redoStackData: state.redoStackData
      }),
      // Assign row ids (persisted rows have none).
      merge: (persisted, current) => {
        const merged = { ...current, ...(persisted as Partial<RotationState>) };
        return {
          ...merged,
          rows: cleanRepeatTags(merged.rows).map(r => (r.id ? r : { ...r, id: crypto.randomUUID() })),
          clipboard: cleanRepeatTags(merged.clipboard)
        };
      },
      // Restores undo/redo stacks without re-running commands.
      onRehydrateStorage: () => state => {
        if (!state) return;
        const ctx: RevivalContext = {
          getRows: () => useRotationStore.getState().rows,
          setRows: rows => {
            rowsRevision++;
            useRotationStore.setState({ rows });
          },
          setFlags: vals => useRotationStore.setState(vals),
          onComplete: () => useRotationStore.getState().recalculate()
        };
        const undoStack = (state.undoStackData || []).map(d => reviveCommand(d, ctx));
        const redoStack = (state.redoStackData || []).map(d => reviveCommand(d, ctx));
        historyManager.restoreStacks(undoStack, redoStack);
      }
    }
  )
);