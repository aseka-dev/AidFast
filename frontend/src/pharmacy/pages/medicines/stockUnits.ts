export function splitUnits(value: number, factorText: string) {
  if (!/^\d+$/.test(factorText) || !Number.isSafeInteger(value) || value < 0) return null;
  const factor = Number(factorText);
  if (!Number.isSafeInteger(factor) || factor <= 0) return null;
  return { packs: Math.floor(value / factor), loose: value % factor };
}
