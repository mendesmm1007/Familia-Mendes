// Conversao monetaria — espelha app/services/money.py.
// BD guarda Integer centimos; UI/JSON usa Float EUR. Arredondamento HALF_UP.

export function eurToCentimos(eur: number | string): number {
  const v = typeof eur === 'string' ? parseFloat(eur) : eur;
  if (!isFinite(v)) return 0;
  // HALF_UP em vez do banker's rounding do Math.round para negativos
  return Math.sign(v) * Math.round(Math.abs(v) * 100);
}

export function centimosToEur(centimos: number): number {
  return Math.round(centimos) / 100;
}
