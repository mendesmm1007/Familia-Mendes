// Medias moveis 50/100/200 dias e pontos de entrada (aprovado a 2026-11-23). So timing dentro da zona
// que os niveis de compra ja autorizam: um ponto exige nivel atingido e um sinal tecnico; nunca bloqueia uma compra.
export type Serie = { d: string; c: number }[];
export const PERIODOS = [50, 100, 200] as const;

export function mediaMovel(s: Serie, n: number): (number | null)[] {
  const out: (number | null)[] = [];
  let soma = 0;
  for (let i = 0; i < s.length; i++) {
    soma += s[i].c;
    if (i >= n) soma -= s[i - n].c;
    out.push(i >= n - 1 ? soma / n : null);
  }
  return out;
}

export type Estado = 'acima' | 'misto' | 'abaixo' | 'a recuperar' | null;
export type Sinal = 'junto da média de 200' | 'a recuperar a média de 50';

// Precos de cada nivel; valorJusto e niveis sao os de hoje, aplicados ao passado so como referencia.
export function analisar(s: Serie, precosNiveis: number[], janelaDias = 504, tolerancia = 0.03) {
  const mm = Object.fromEntries(PERIODOS.map((n) => [n, mediaMovel(s, n)])) as Record<number, (number | null)[]>;
  const primeiroNivel = precosNiveis.length ? Math.max(...precosNiveis) : null;
  const sinalEm = (i: number): Sinal | null => {
    const c = s[i].c, m50 = mm[50][i], m200 = mm[200][i];
    if (m200 != null && Math.abs(c / m200 - 1) <= tolerancia) return 'junto da média de 200';
    if (m50 != null && i > 0 && mm[50][i - 1] != null && s[i - 1].c < (mm[50][i - 1] as number) && c >= m50) {
      // Recuperar a de 50 so conta se nos 20 dias antes esteve abaixo de todas as medias.
      for (let k = Math.max(0, i - 20); k < i; k++) if (PERIODOS.every((n) => mm[n][k] != null && s[k].c < (mm[n][k] as number))) return 'a recuperar a média de 50';
    }
    return null;
  };
  const ini = Math.max(0, s.length - janelaDias);
  const pontos: { d: string; c: number; sinal: Sinal }[] = [];
  for (let i = ini; i < s.length; i++) {
    if (primeiroNivel == null || s[i].c > primeiroNivel) continue;
    const sn = sinalEm(i);
    // Um ponto por episodio: ignora sinais iguais nos 10 dias seguintes.
    if (sn && !pontos.some((p) => p.sinal === sn && diasEntre(p.d, s[i].d) < 15)) pontos.push({ d: s[i].d, c: s[i].c, sinal: sn });
  }
  const u = s.length - 1;
  const acima = PERIODOS.filter((n) => mm[n][u] != null && s[u].c > (mm[n][u] as number)).length;
  const conhecidas = PERIODOS.filter((n) => mm[n][u] != null).length;
  let estado: Estado = conhecidas < 3 ? null : acima === 3 ? 'acima' : acima === 0 ? 'abaixo' : 'misto';
  if (estado === 'misto' && sinalEm(u) === 'a recuperar a média de 50') estado = 'a recuperar';
  const sinalHoje = u >= 0 ? sinalEm(u) : null;
  return {
    serie: s.slice(ini).map((p, j) => ({ d: p.d, c: p.c, m50: mm[50][ini + j], m100: mm[100][ini + j], m200: mm[200][ini + j] })),
    estado, sinal_hoje: sinalHoje,
    entrada_hoje: sinalHoje != null && primeiroNivel != null && u >= 0 && s[u].c <= primeiroNivel,
    medias: Object.fromEntries(PERIODOS.map((n) => [n, u >= 0 ? mm[n][u] : null])),
    pontos,
  };
}

const diasEntre = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400e3;
