export const quantity = (value: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }).format(value);
export const unitName = (unit: string, value: number) => value === 1 ? unit : unit + 's';
export const words = (value: string) => value.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
export const calendarDate = (value: string) => value
  ? new Date(value).toLocaleDateString('en-GB', { timeZone: 'Asia/Colombo', dateStyle: 'medium' }) : '-';
export const price = (value: unknown) => value == null ? '-'
  : typeof value === 'object' && '$numberDecimal' in value ? String((value as { $numberDecimal: string }).$numberDecimal)
  : String(value);
export const stockLabel: Record<'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK', string> =
  { IN_STOCK: 'In stock', LOW_STOCK: 'Low stock', OUT_OF_STOCK: 'Out of stock' };
