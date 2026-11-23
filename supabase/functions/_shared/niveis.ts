// Niveis de compra por fases (aprovado a 2026-11-23, opcao A): o primeiro nivel nunca fica acima do
// minimo do plano (30% abaixo do valor justo); a qualidade e a volatilidade so mexem no inicio
// (qualidade media comeca mais fundo), no espacamento e no numero de niveis. Funcoes puras.

export type Escalao = 'baixa' | 'media' | 'alta';

export interface RegrasNiveis {
  minimo_plano: number; qual_alta: number; qual_media: number; inicio_media: number;
  vol_baixa_ate: number; vol_alta_desde: number;
  esp_alta: [number, number, number]; esp_media: [number, number, number];
}

export interface Nivel { n: number; desconto: number; preco: number | null; peso: number; atingido: boolean }
export interface Niveis {
  elegivel: boolean; motivo: string | null; qualidade: Escalao | null; volatilidade: Escalao | null; vol: number | null;
  niveis: Nivel[]; actual: number; proximo: Nivel | null; distancia_proximo: number | null; ajuste: { razao: string } | null;
}

export function volatilidade(fechos: Record<string, number>, meses = 36): { vol: number | null; queda_max: number | null; meses: number } {
  const ks = Object.keys(fechos).sort(), r: number[] = [];
  for (let i = 1; i < ks.length; i++) if (fechos[ks[i - 1]] > 0) r.push(fechos[ks[i]] / fechos[ks[i - 1]] - 1);
  const x = r.slice(-meses), n = x.length;
  let pico = 0, queda = 0;
  for (const k of ks) { const c = fechos[k]; pico = Math.max(pico, c); if (pico) queda = Math.max(queda, 1 - c / pico); }
  if (n < 18) return { vol: null, queda_max: ks.length ? queda : null, meses: n };
  const m = x.reduce((s, v) => s + v, 0) / n;
  const dp = Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1));
  return { vol: dp * Math.sqrt(12), queda_max: queda, meses: n };
}

export function escalaoVol(vol: number | null, R: RegrasNiveis): Escalao | null {
  return vol == null ? null : vol <= R.vol_baixa_ate ? 'baixa' : vol >= R.vol_alta_desde ? 'alta' : 'media';
}

const PESOS: Record<'alta' | 'media', number[]> = { alta: [0.25, 0.25, 0.25, 0.25], media: [0.3, 0.35, 0.35] };

export function calcularNiveis(
  q: { score: number | null }, vol: number | null, valorJusto: number | null, preco: number | null, R: RegrasNiveis,
  ajuste?: { descontos: number[]; pesos?: number[]; razao: string } | null,
): Niveis {
  const qs = q.score, ve = escalaoVol(vol, R);
  const qe: Escalao | null = qs == null ? null : qs >= R.qual_alta ? 'alta' : qs >= R.qual_media ? 'media' : 'baixa';
  const vazio = (motivo: string): Niveis => ({ elegivel: false, motivo, qualidade: qe, volatilidade: ve, vol, niveis: [], actual: 0, proximo: null, distancia_proximo: null, ajuste: null });
  if (!valorJusto) return vazio('Sem valor justo');
  let descontos: number[], pesos: number[];
  if (ajuste?.descontos?.length) {
    descontos = ajuste.descontos.map((d) => Math.max(d, R.minimo_plano)).sort((a, b) => a - b);
    pesos = ajuste.pesos?.length === descontos.length ? ajuste.pesos : descontos.map(() => 1 / descontos.length);
  } else {
    if (qe == null) return vazio('Sem score de qualidade');
    if (qe === 'baixa') return vazio(`Qualidade abaixo de ${R.qual_media}: não entra`);
    const esp = (qe === 'alta' ? R.esp_alta : R.esp_media)[ve === 'baixa' ? 0 : ve === 'alta' ? 2 : 1];
    const inicio = qe === 'alta' ? R.minimo_plano : Math.max(R.inicio_media, R.minimo_plano);
    pesos = PESOS[qe];
    descontos = pesos.map((_, i) => inicio + i * esp);
  }
  const desc = preco ? 1 - preco / valorJusto : null;
  const niveis = descontos.map((d, i) => ({ n: i + 1, desconto: d, preco: valorJusto * (1 - d), peso: pesos[i], atingido: desc != null && desc >= d - 1e-9 }));
  const actual = niveis.filter((x) => x.atingido).length, proximo = niveis[actual] ?? null;
  return {
    elegivel: true, motivo: null, qualidade: qe, volatilidade: ve, vol, niveis, actual, proximo,
    distancia_proximo: proximo?.preco && preco ? proximo.preco / preco - 1 : null,
    ajuste: ajuste?.descontos?.length ? { razao: ajuste.razao } : null,
  };
}

export function regrasDe(P: Record<string, number>): RegrasNiveis {
  return {
    minimo_plano: P.niveis_minimo_plano, qual_alta: P.niveis_qual_alta, qual_media: P.niveis_qual_media, inicio_media: P.niveis_inicio_media,
    vol_baixa_ate: P.niveis_vol_baixa_ate, vol_alta_desde: P.niveis_vol_alta_desde,
    esp_alta: [P.niveis_esp_alta_vb, P.niveis_esp_alta_vm, P.niveis_esp_alta_va],
    esp_media: [P.niveis_esp_media_vb, P.niveis_esp_media_vm, P.niveis_esp_media_va],
  };
}
