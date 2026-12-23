// Variant rows with raw values and % of a baseline.
import React, { useState } from 'react';
import { AvatarIcon } from '../common/AvatarIcon';
import { tip, TooltipManager } from '../../utils/Common';
import type { ImageFolder } from '../../data/db';

type Baseline = number | null | undefined;
// A pair is a lowest and highest value. undefined: calculating; null: n/a.
type ComparisonValue = number | [number, number] | null | undefined;

export interface ComparisonColumn {
  label: string;
}

export interface ComparisonRow {
  key: string;
  label: React.ReactNode;
  icon?: { name: string; folder: ImageFolder; rect?: boolean };
  // One per column.
  values: ComparisonValue[];
  // e.g. "S2 rotation"
  tag?: string;
  tagTooltip?: string;
  isSelected?: boolean;
  error?: string;
  labelTooltip?: string;
  removable?: boolean;
  // Shown under the row once opened; the row then toggles them instead of being picked.
  children?: ComparisonRow[];
}

interface ComparisonTableProps {
  columns: ComparisonColumn[];
  rows: ComparisonRow[];
  // 100% value, shared or per column.
  baseline: Baseline | Baseline[];
  onSelectRow?: (key: string) => void;
  onRemoveRow?: (key: string) => void;
  formatValue?: (value: number) => string;
  unitLabel?: string;
}

const formatFull = (v: number): string => Math.round(v).toLocaleString();

export const ComparisonTable: React.FC<ComparisonTableProps> = ({ columns, rows, baseline, onSelectRow, onRemoveRow, formatValue = formatFull, unitLabel }) => {
  const baselineFor = (col: number): Baseline => (Array.isArray(baseline) ? baseline[col] : baseline);
  const [openKeys, setOpenKeys] = useState<string[]>([]);
  const toggleOpen = (key: string) => setOpenKeys(keys => (keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key]));

  const renderValue = (value: ComparisonValue, col: number) => {
    const base = baselineFor(col);
    if (value === undefined) return <span className="guide-cmp-pending" />;
    if (value === null || !base) return <span className="text-dim">—</span>;
    const [low, high] = Array.isArray(value) ? value : [value, value];
    const raws = [...new Set([formatValue(low), formatValue(high)])];
    const pcts = (raws.length > 1 ? [low, high] : [high]).map(v => (v / base) * 100);
    return (
      <>
        <span className="guide-cmp-raw">
          <span className="guide-cmp-raw-value">{raws.join(' → ')}</span>
          {unitLabel && <span className="guide-cmp-raw-unit caps-tag">{unitLabel}</span>}
        </span>
        <span className="guide-cmp-pct">
          {pcts.map((pct, i) => (
            <React.Fragment key={i}>
              {i > 0 && ' → '}
              <span className={pct > 100.05 ? 'is-up' : pct < 99.95 ? 'is-down' : ''}>{pct.toFixed(pcts.length > 1 ? 1 : 2)}%</span>
            </React.Fragment>
          ))}
        </span>
      </>
    );
  };

  const hasChildren = rows.some(row => row.children);
  const shownRows = rows.flatMap(row => {
    const isOpen = !!row.children && openKeys.includes(row.key);
    return [{ row, isOpen, isChild: false }, ...(isOpen ? row.children! : []).map(child => ({ row: child, isOpen: false, isChild: true }))];
  });

  return (
    <div className={`guide-cmp-table ${columns.length > 1 ? 'is-multi' : ''}`} style={{ '--guide-cmp-cols': columns.length } as React.CSSProperties}>
      {columns.length > 1 && (
        <div className="guide-cmp-head caps-label">
          <span />
          {columns.map(col => (
            <span key={col.label} className="guide-cmp-col-label">
              {col.label}
            </span>
          ))}
        </div>
      )}
      {shownRows.map(({ row, isOpen, isChild }) => (
        <div
          key={row.key}
          className={`guide-cmp-row ${row.isSelected ? 'is-selected' : ''} ${row.children || onSelectRow ? 'is-clickable' : ''} ${isChild ? 'is-child' : ''}`}
          onClick={row.children ? () => toggleOpen(row.key) : onSelectRow ? () => onSelectRow(row.key) : undefined}
        >
          <span className="guide-cmp-label">
            {hasChildren && !isChild && (
              <span className={`ranking-row-expand-icon ${isOpen ? 'is-open' : ''}`} style={row.children ? undefined : { visibility: 'hidden' }}>▶</span>
            )}
            {row.icon && (
              <AvatarIcon
                name={row.icon.name}
                folder={row.icon.folder}
                className={`avatar-sm ${row.icon.rect ? 'avatar-rect' : ''}`}
              />
            )}
            <span className="guide-cmp-label-text" {...(row.labelTooltip ? tip(row.labelTooltip) : {})}>{row.label}</span>
            {row.tag && (
              <span className="guide-cmp-tag caps-tag pill-badge" {...(row.tagTooltip ? tip(row.tagTooltip) : {})}>{row.tag}</span>
            )}
            {row.removable && onRemoveRow && (
              <button
                type="button"
                className="guide-cmp-remove"
                aria-label="Remove"
                {...tip('Remove')}
                onClick={e => { e.stopPropagation(); TooltipManager.hide(); onRemoveRow(row.key); }}
              >
                ×
              </button>
            )}
          </span>
          {row.values.map((value, i) => (
            <span key={columns[i].label} className="guide-cmp-value">
              {row.error ? <span className="guide-cmp-error" {...tip(row.error)}>Error</span> : renderValue(value, i)}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
};
