// Normalização de descritivos — porto de categorizador_ia.normalizar_descritivo.
export function normalizarDescritivo(s: string | null): string {
  if (!s) return '';
  let r = s.toLowerCase().trim();
  r = r.replace(/[/\\.\-_,;:]+/g, ' ');
  r = r.replace(/\b\d{1,2}\s+\d{1,2}(\s+\d{2,4})?\b/g, '');
  r = r.replace(/\b\d{1,3}\b/g, '');
  r = r.replace(/\s+/g, ' ').trim();
  return r;
}
