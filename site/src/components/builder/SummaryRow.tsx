// Summary row for one node; cells open their sub-panel.
import React from 'react';
import type { MechanicNode } from '../../types';
import { useBuilderStore } from '../../store/useBuilderStore';
import { TypeTag } from '../common/TypeTag';
import { GAME_DEFAULTS } from '../../data/db';
import { displayTimeVal, resAbbr, resFullName, sumNumeric, castTagColor, dmgTagColor, resolveDefaultNum, makeTimeBlur } from './mechanicNodeHelpers';
import { tip, formatNum } from '../../utils/Common';
import type { PanelKey } from './MechanicNodeCard';
import { NodeChangeBadge } from './NodeChangeBadge';
import { CloseIcon } from '../common/icons';

const chevronIcon = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
    <path d="M8 5v14l11-7z" />
  </svg>
);

interface SummaryRowProps {
  nodeId: string;
  data: MechanicNode;
  updateNode: (patch: Partial<MechanicNode>) => void;
  activeTrigger: PanelKey | null;
  toggleTrigger: (key: PanelKey) => (e: React.MouseEvent) => void;
  setActiveTrigger: (key: PanelKey) => void;
  removeMechanicNode: (nodeId: string) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFieldMouseEnter: (key: PanelKey) => void;
  onFieldMouseLeave: () => void;
  setCastSelect: (v: string) => void;
  setDmgSelect: (v: string) => void;
  setCastResType: (v: string) => void;
  setCastResAmt: (v: string) => void;
  groupSiblings?: { repeat?: [string, MechanicNode]; release?: [string, MechanicNode] };
  childOfHold?: 'Repeat' | 'Release';
  draggable: boolean;
  isDragging: boolean;
  dragOverPosition: 'before' | 'after' | null;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  onDragEnd?: (e: React.DragEvent) => void;
}

export const SummaryRow: React.FC<SummaryRowProps> = ({
  nodeId, data, updateNode, activeTrigger, toggleTrigger, setActiveTrigger, removeMechanicNode,
  onMouseEnter, onMouseLeave, onFieldMouseEnter, onFieldMouseLeave,
  setCastSelect, setDmgSelect, setCastResType, setCastResAmt, groupSiblings, childOfHold,
  draggable, isDragging, dragOverPosition, onDragStart, onDragOver, onDragLeave, onDrop, onDragEnd
}) => {
  const hitMultsArr = Array.isArray(data.hitMults) ? data.hitMults : [];
  // '%' marks percent-scaling mults.
  const isPctEntry = (v: number | string) => typeof v === 'string' && v.includes('%');
  const sumEntries = (arr: (number | string)[]): number => arr.reduce<number>((sum, v) => {
    const n: number = typeof v === 'number' ? v : parseFloat(v.replace('%', ''));
    return isNaN(n) ? sum : sum + n;
  }, 0);
  const pctEntries = hitMultsArr.filter(isPctEntry);
  const flatEntries = hitMultsArr.filter(v => !isPctEntry(v));
  const hasUnparsed = hitMultsArr.some(v => isNaN(parseFloat(String(v).replace('%', ''))));
  const ellipsis = hasUnparsed ? '…' : '';

  let multSummaryLabel = '—';
  if (hitMultsArr.length > 0) {
    if (flatEntries.length === 0) multSummaryLabel = `${formatNum(sumEntries(pctEntries))}%${ellipsis}`;
    else if (pctEntries.length === 0) multSummaryLabel = `${formatNum(sumEntries(flatEntries))} flat${ellipsis}`;
    else multSummaryLabel = `${formatNum(sumEntries(pctEntries))}% + ${formatNum(sumEntries(flatEntries))} flat${ellipsis}`;
  }

  const physicsSummaryLabel = `${data.input || '—'}${data.inputType ? ` · ${data.inputType}` : ''}`;
  const hitResourceKeys = Object.keys(data.hitResources || {});

  const { baseStats } = useBuilderStore();
  const nameFlagTags: { label: string; tooltip: string }[] = [
    ...(data.isPassive ? [{ label: 'Passive', tooltip: 'Fires automatically, not a player-cast action' }] : []),
    ...(data.isSwapInDefault ? [{ label: 'Default Swap-In', tooltip: 'Used automatically when swapping onto this unit' }] : []),
    ...(data.simultaneous ? [{ label: 'Simultaneous', tooltip: 'Always cast during another move; no animation of its own' }] : []),
    ...(data.allowSimultaneous ? [{ label: 'Can Be Simultaneous', tooltip: 'Offers Simultaneous timing' }] : []),
    ...(data.hitCondition ? [{ label: 'Hit Condition', tooltip: `Hits only land when: ${data.hitCondition}` }] : []),
    ...(data.variantOf ? [{ label: `Variant of ${data.variantOf}`, tooltip: 'Rules and effects naming that move cover this one too' }] : []),
    ...(data.altInputs || []).map(b => ({ label: `or ${b.inputType ? `${b.inputType} ` : ''}${b.input}`, tooltip: 'Also accepts this input' })),
    ...(data.inputType === 'Hold' && groupSiblings?.repeat ? [{ label: '+ Repeat', tooltip: 'This Hold has a linked Repeat mechanic' }] : []),
    ...(data.inputType === 'Hold' && groupSiblings?.release ? [{ label: '+ Release', tooltip: 'This Hold has a linked Release mechanic' }] : []),
    ...(data.modeScope === 'mode1' ? [{ label: baseStats.mode1Name || 'Mode 1', tooltip: 'Only available in Mode 1' }] : []),
    ...(data.modeScope === 'mode2' ? [{ label: baseStats.mode2Name || 'Mode 2', tooltip: 'Only available in Mode 2' }] : []),
    ...((data.effects?.length ?? 0) > 0 ? [{ label: `Effects +${data.effects!.length}`, tooltip: 'Open Identity to view/edit the Effects Array' }] : [])
  ];

  // Timing Modifiers column: tags only the set fields.
  const dslEvalCtx = { default: GAME_DEFAULTS };
  const cancelTimings = data.cancelTimings || [];
  const freezeVal = resolveDefaultNum(data.freezeTime, dslEvalCtx);
  const freezeStartVal = resolveDefaultNum(data.freezeStart, dslEvalCtx);
  const motionStopVal = resolveDefaultNum(data.motionStop, dslEvalCtx);
  const motionStopStartVal = resolveDefaultNum(data.motionStopStart, dslEvalCtx);
  const swapVal = resolveDefaultNum(data.swapTiming, dslEvalCtx);
  const priorityVal = data.isPassive ? null : resolveDefaultNum(data.priority, dslEvalCtx);
  const comboVal = resolveDefaultNum(data.comboWindow, dslEvalCtx);

  const timingModTags: { label: string; tooltip: string }[] = [
    ...cancelTimings.map(ct => ({
      label: `Cancel ${ct.time}f${ct.hits ? `·${ct.hits}h` : ''}`,
      tooltip: ct.triggerRule ? `Rule: ${ct.triggerRule}` : 'Cancel Timing'
    })),
    ...(freezeVal !== null ? [{ label: `Freeze ${formatNum(freezeVal)}f${freezeStartVal ? ` @${formatNum(freezeStartVal)}f` : ''}`, tooltip: freezeStartVal ? 'Freeze Time, starting at Freeze Start' : 'Freeze Time' }] : []),
    ...(motionStopVal !== null ? [{ label: `Motion ${formatNum(motionStopVal)}f${motionStopStartVal ? ` @${formatNum(motionStopStartVal)}f` : ''}`, tooltip: motionStopStartVal ? 'Motion Stop, starting at Motion Stop Start' : 'Motion Stop' }] : []),
    ...(swapVal !== null ? [{ label: `Swap ${formatNum(swapVal)}f`, tooltip: 'Swap Time' }] : []),
    ...(priorityVal !== null ? [{ label: `Prio ${formatNum(priorityVal)}`, tooltip: 'Priority' }] : []),
    ...(data.isPassive ? [] : (data.priorityTimeline || []).map(step => {
      const value = resolveDefaultNum(step.priority, dslEvalCtx);
      return { label: `Prio ${value !== null ? formatNum(value) : step.priority} @${step.time}f`, tooltip: 'Priority Timeline step' };
    })),
    ...(comboVal !== null ? [{ label: `Combo ${formatNum(comboVal)}f`, tooltip: 'Combo Window' }] : [])
  ];

  const maxCharges = data.maxCharges !== undefined && data.maxCharges !== '' ? parseInt(String(data.maxCharges), 10) : 1;
  const cooldownTags: { label: string; tooltip: string }[] = [
    ...(data.cooldown !== undefined && data.cooldown !== '' ? [{ label: displayTimeVal(data.cooldown, 's'), tooltip: 'Cooldown' }] : []),
    ...(maxCharges > 1 ? [{ label: `×${maxCharges}`, tooltip: `${maxCharges} independent uses, each recharging on its own -- always fully charged at the start of a rotation` }] : []),
    ...(data.shareCooldownWith ? [{ label: '⇄', tooltip: `Also starts ${data.shareCooldownWith}'s own cooldown when this is cast` }] : [])
  ];

  const dragClass = dragOverPosition === 'before' ? 'drag-over-top' : dragOverPosition === 'after' ? 'drag-over-bottom' : '';

  return (
    <tr
      className={`mech-row ${draggable ? 'is-draggable' : ''} ${isDragging ? 'is-dragging' : ''} ${dragClass}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      <td
        className={`mech-col-expand mech-trigger-cell ${activeTrigger === 'identity' ? 'is-active' : ''}`}
        onClick={toggleTrigger('identity')}
        onMouseEnter={() => onFieldMouseEnter('identity')}
        onMouseLeave={onFieldMouseLeave}
      >
        <span className="collapse-icon" style={{ transform: activeTrigger ? 'rotate(90deg)' : 'none' }}>{chevronIcon}</span>
      </td>

      <td
        className={`mech-col-name mech-trigger-cell ${activeTrigger === 'identity' ? 'is-active' : ''}`}
        onClick={toggleTrigger('identity')}
        onMouseEnter={() => onFieldMouseEnter('identity')}
        onMouseLeave={onFieldMouseLeave}
      >
        <div className="mech-name-line">
          <span className={`mech-name-display ${childOfHold ? 'mech-child-name' : ''}`}>{data.name || 'New Mechanic'}</span>
          <NodeChangeBadge nodeId={nodeId} />
        </div>
        {nameFlagTags.length > 0 && (
          <div className="mech-tag-row mech-name-flags">
            {nameFlagTags.map((t, i) => (
              <TypeTag key={i} val={t.label} label={t.label} tooltip={t.tooltip} />
            ))}
          </div>
        )}
      </td>

      <td
        className={`mech-col-cast mech-trigger-cell ${activeTrigger === 'castTags' ? 'is-active' : ''}`}
        onClick={toggleTrigger('castTags')}
        onMouseEnter={() => onFieldMouseEnter('castTags')}
        onMouseLeave={onFieldMouseLeave}
      >
        <div className="mech-tag-row">
          {(data.castTypes || []).map((t, i) => (
            <TypeTag
              key={i}
              val={t}
              label={t}
              color={castTagColor(t)}
              onClick={(e: React.MouseEvent) => {
                e.stopPropagation();
                setCastSelect(t);
                updateNode({ castTypes: data.castTypes?.filter((_, idx) => idx !== i) });
                setActiveTrigger('castTags');
              }}
              onRemove={() => updateNode({ castTypes: data.castTypes?.filter((_, idx) => idx !== i) })}
            />
          ))}
          <button type="button" className={`tag-add-btn ${activeTrigger === 'castTags' ? 'is-open' : ''}`}>+</button>
        </div>
      </td>

      <td
        className={`mech-col-dmg mech-trigger-cell ${activeTrigger === 'dmgTags' ? 'is-active' : ''}`}
        onClick={toggleTrigger('dmgTags')}
        onMouseEnter={() => onFieldMouseEnter('dmgTags')}
        onMouseLeave={onFieldMouseLeave}
      >
        <div className="mech-tag-row">
          {(data.dmgTypes || []).map((t, i) => (
            <TypeTag
              key={i}
              val={t}
              label={t}
              color={dmgTagColor(t)}
              onClick={(e: React.MouseEvent) => {
                e.stopPropagation();
                setDmgSelect(t);
                updateNode({ dmgTypes: data.dmgTypes?.filter((_, idx) => idx !== i) });
                setActiveTrigger('dmgTags');
              }}
              onRemove={() => updateNode({ dmgTypes: data.dmgTypes?.filter((_, idx) => idx !== i) })}
            />
          ))}
          <button type="button" className={`tag-add-btn ${activeTrigger === 'dmgTags' ? 'is-open' : ''}`}>+</button>
        </div>
      </td>

      <td
        className={data.isPassive ? 'mech-col-disabled' : `mech-trigger-cell ${activeTrigger === 'inputs' ? 'is-active' : ''}`}
        onClick={data.isPassive ? undefined : toggleTrigger('inputs')}
        onMouseEnter={data.isPassive ? undefined : () => onFieldMouseEnter('inputs')}
        onMouseLeave={data.isPassive ? undefined : onFieldMouseLeave}
      >
        {data.isPassive ? <span className="dim">—</span> : <span className="mech-sum-text">{physicsSummaryLabel}</span>}
      </td>

      <td
        className={`mech-col-num mech-trigger-cell ${activeTrigger === 'hits' ? 'is-active' : ''}`}
        onClick={toggleTrigger('hits')}
        onMouseEnter={() => onFieldMouseEnter('hits')}
        onMouseLeave={onFieldMouseLeave}
      >
        <span className="mech-sum-text">{multSummaryLabel}</span>
      </td>

      <td className="mech-col-num">
        <input
          type="text"
          className="cell-value"
          value={displayTimeVal(data.actionDuration, 'f')}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => updateNode({ actionDuration: e.target.value })}
          onBlur={makeTimeBlur(data, updateNode, 'actionDuration', 'frames')}
          placeholder="—"
        />
      </td>

      <td
        className={`mech-trigger-cell ${activeTrigger === 'timeMods' ? 'is-active' : ''}`}
        onClick={toggleTrigger('timeMods')}
        onMouseEnter={() => onFieldMouseEnter('timeMods')}
        onMouseLeave={onFieldMouseLeave}
      >
        <div className="mech-tag-row">
          {timingModTags.length === 0 ? <span className="dim">—</span> : timingModTags.map((t, i) => (
            <TypeTag key={i} val={t.label} label={t.label} tooltip={t.tooltip} />
          ))}
        </div>
      </td>

      <td
        className={`mech-col-castres mech-trigger-cell ${activeTrigger === 'castRes' ? 'is-active' : ''}`}
        onClick={toggleTrigger('castRes')}
        onMouseEnter={() => onFieldMouseEnter('castRes')}
        onMouseLeave={onFieldMouseLeave}
      >
        <div className="mech-tag-row">
          {Object.entries(data.castResources || {}).map(([k, v]) => (
            <TypeTag
              key={k}
              val={String(v)}
              label={`${resAbbr(k)} ${Number(v) > 0 ? '+' + v : v}`}
              tooltip={resFullName(k, baseStats)}
              onClick={(e: React.MouseEvent) => {
                e.stopPropagation();
                setCastResType(k);
                setCastResAmt(String(v));
                const updated = { ...(data.castResources || {}) };
                delete updated[k];
                updateNode({ castResources: updated });
                setActiveTrigger('castRes');
              }}
              onRemove={() => {
                const updated = { ...(data.castResources || {}) };
                delete updated[k];
                updateNode({ castResources: updated });
              }}
            />
          ))}
          <button type="button" className={`tag-add-btn ${activeTrigger === 'castRes' ? 'is-open' : ''}`}>+</button>
        </div>
      </td>

      <td
        className={`mech-trigger-cell ${activeTrigger === 'hits' ? 'is-active' : ''}`}
        onClick={toggleTrigger('hits')}
        onMouseEnter={() => onFieldMouseEnter('hits')}
        onMouseLeave={onFieldMouseLeave}
      >
        <div className="mech-tag-row">
          {hitResourceKeys.length === 0 ? <span className="dim">—</span> : hitResourceKeys.map(k => (
            <TypeTag key={k} val={k} label={`${resAbbr(k)} ${formatNum(sumNumeric(data.hitResources?.[k]))}`} tooltip={resFullName(k, baseStats)} />
          ))}
        </div>
      </td>

      <td
        className={`mech-col-num mech-trigger-cell ${activeTrigger === 'cooldown' ? 'is-active' : ''}`}
        onClick={toggleTrigger('cooldown')}
        onMouseEnter={() => onFieldMouseEnter('cooldown')}
        onMouseLeave={onFieldMouseLeave}
      >
        <div className="mech-tag-row">
          {cooldownTags.length === 0 ? <span className="dim">—</span> : cooldownTags.map((t, i) => (
            <TypeTag key={i} val={t.label} label={t.label} tooltip={t.tooltip} />
          ))}
        </div>
      </td>

      <td className="mech-col-remove">
        <button
          type="button"
          className="base-btn icon-btn remove-node-btn btn-danger icon-btn-sm"
          onClick={() => removeMechanicNode(nodeId)}
          {...tip('Delete Node (stays listed, dimmed, to restore)')}
        >
          <CloseIcon size={12} />
        </button>
      </td>
    </tr>
  );
};
