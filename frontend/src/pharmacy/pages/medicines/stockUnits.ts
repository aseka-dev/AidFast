// The ledger and reorder threshold are integer dispensing units. A label like
// "100 mL" is descriptive and does not say how many bottles a pack contains.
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
