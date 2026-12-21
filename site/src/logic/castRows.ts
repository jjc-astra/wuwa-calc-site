// Relations between rotation rows and the moves they cast.
import { DataLoader } from '../utils/DataLoader';
import { MechanicKey } from '../utils/MechanicKey';

/** Cast alongside the previous move (a Simultaneous row, or an echo that always is): it neither ends a move nor follows one. */
export const isCastAlongside = (row: any): boolean =>
  row?.timing === 'Simultaneous' || !!(row?.action && DataLoader.mechanicsDB[row.action]?.simultaneous);

// The neighbour in `link` direction, past the unit's own rows cast alongside.
function castNeighbour(row: any, link: 'nextRow' | 'prevRow'): any {
  let other = row?.[link];
  while (other?.unit === row?.unit && isCastAlongside(other) && other[link]) other = other[link];
  return other;
}

/** The row cast after this one, past the unit's own rows cast alongside. */
export const nextCastRow = (row: any): any => castNeighbour(row, 'nextRow');

/** The row cast before this one, past the unit's own rows cast alongside. */
export const prevCastRow = (row: any): any => castNeighbour(row, 'prevRow');

const isOutro = (action: string | undefined): boolean => !!(action && DataLoader.mechanicsDB[action]?.castTypes?.includes('Outro'));

/** True when the unit leaves the field during this row's move: its own Outro or another unit is next. An Outro is the swap itself. */
export function isSwapOut(row: any): boolean {
  const next = nextCastRow(row);
  return !!next?.unit && !isOutro(row.action) && (next.unit !== row.unit || isOutro(next.action));
}

/** True when this row's move brings the unit on field. */
export const isSwapIn = (row: any): boolean => prevCastRow(row)?.unit !== row?.unit;

/** True when `action` is one of `keys`, or a variant (`variantOf`) of one. */
export function isOneOfMoves(action: string | null | undefined, keys: string[]): boolean {
  if (!action) return false;
  const base = DataLoader.mechanicsDB[action]?.variantOf;
  return keys.includes(action) || (!!base && keys.includes(MechanicKey.build(MechanicKey.parse(action).namespace, base)));
}
