import type { Batch } from './inventoryApi';

export const stockLabel: Record<'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK', string> =
  { IN_STOCK: 'In stock', LOW_STOCK: 'Low stock', OUT_OF_STOCK: 'Out of stock' };
export const words = (value: string) =>
  value.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
export const quantity = (value: number) =>
  new Intl.NumberFormat('en-GB', { maximumFractionDigits: 6 }).format(value);
export function calendarDate(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' });
}
export function price(value: Batch['retailPrice']) {
  if (value == null) return '—';
  const text = typeof value === 'object' ? value.$numberDecimal : String(value);
  return text ? 'LKR ' + text : '—';
}

export function unitName(unit: string, count: number) {
  return count !== 1 && /^(unit|tablet|capsule|sachet|bottle|piece|inhaler|strip|pack|kit|tube|vial|ampoule|jar)$/i.test(unit)
    ? unit + 's' : unit;
}
