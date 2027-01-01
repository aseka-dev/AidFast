export function wholeUnits(raw: string): number | null {
  const value = raw.trim();
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

export function packUnits(packs: string, factor: string, loose = '0'): number | null {
  const count = wholeUnits(packs);
  const size = wholeUnits(factor);
  const extra = wholeUnits(loose);
  if (count === null || !size || extra === null || extra >= size) return null;
  const result = count * size + extra;
  return Number.isSafeInteger(result) ? result : null;
}

export function splitUnits(quantity: number, factor: string) {
  const size = wholeUnits(factor);
  if (!size || !Number.isSafeInteger(quantity) || quantity < 0) return null;
  return { packs: Math.floor(quantity / size), loose: quantity % size };
}
