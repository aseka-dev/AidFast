import type { Batch } from './inventoryApi';

export const stockLabel = { IN_STOCK: 'In stock', LOW_STOCK: 'Low stock', OUT_OF_STOCK: 'Out of stock' };
export const words = (value: string) => value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ');
export const quantity = (value: number) => value.toLocaleString('en-GB');
export function calendarDate(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
export function price(value: Batch['retailPrice']) {
  if (value == null) return '—';
  const text = typeof value === 'object' ? value.$numberDecimal : String(value);
  return text ? 'LKR ' + text : '—';
}

// Keep custom abbreviations and already plural labels exactly as the pharmacy entered them.
export function unitName(unit: string, count: number) {
  return count !== 1 && /^(unit|tablet|capsule|sachet|bottle|piece|inhaler|strip|pack|kit|tube|vial|ampoule|jar)$/i.test(unit)
    ? unit + 's' : unit;
}
