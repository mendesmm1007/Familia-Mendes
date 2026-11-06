// Revisao de posicoes (as 5 regras de venda), so para a revisao anual. Funcoes puras.
// Estados: ok, atencao (informacao ou sinal isolado), aplica (a regra aplica-se), pergunta (exige o juizo do Alexandre).
export type Estado = 'ok' | 'atencao' | 'aplica' | 'pergunta';
export interface Regra { n: number; nome: string; estado: Estado; texto: string; sinais?: string[] }

interface Anual { fim: string; receita: number | null; margem_op: number | null; fcf_acao: number | null }
interface Trim { fim: string; receita?: number }
export interface Candidato { t: string; nome: string; score: number | null; preco: number | null; categoria: string | null; desconto: number | null; tech: boolean }

export interface Entrada {
  ticker: string; peso_directo: number; peso_transparencia: number | null;
  score: number | null; preco: number | null; categoria: string | null;
  roic: number | null; var_acoes: number | null; anos: Anual[]; trimestres: Trim[];
  veredicto: { nivel: string; texto?: string } | null; tem_ficha: boolean;
  limite_directo: number; limite_empresa: number;
}

const caiDoisSeguidos = (v: (number | null)[]) => {
  const x = v.filter((n): n is number => n != null);
  return x.length >= 3 && x[x.length - 1] < x[x.length - 2] && x[x.length - 2] < x[x.length - 3];
};

// Trimestres seguidos com receita abaixo do mesmo trimestre do ano anterior (fecho entre 330 e 400 dias antes).
export function trimestresEmQueda(t: Trim[]): number {
  const yoy = (i: number) => {
    const q = t[i], h = t.find((x) => { const d = (Date.parse(q.fim) - Date.parse(x.fim)) / 86400e3; return d >= 330 && d <= 400; });
    return q.receita != null && h?.receita != null ? q.receita < h.receita : null;
  };
  let n = 0;
  for (let i = t.length - 1; i >= 0; i--) { const y = yoy(i); if (y === true) n++; else break; }
  return n;
}

export function avaliarPosicao(e: Entrada, candidatos: Candidato[], techAcima: boolean): { regras: Regra[]; resultado: 'Manter' | 'Atenção' | 'Rever' } {
  const r: Regra[] = [];
  // 1. Tese
  if (e.veredicto?.nivel === 'veta') r.push({ n: 1, nome: 'Tese', estado: 'aplica', texto: 'O contexto veta: ' + (e.veredicto.texto ?? 'risco grave identificado') + '. Confirma se a tese quebrou.' });
  else r.push({ n: 1, nome: 'Tese', estado: 'pergunta', texto: (e.tem_ficha ? 'Se não a tivesses, comprarias hoje? Confirma a tese e os gatilhos da ficha.' : 'Sem ficha de análise: a tese não está escrita.') + (e.veredicto?.nivel === 'cautela' ? ' Contexto pede cautela.' : '') });
  // 2. Deterioracao consistente (um sinal isolado nao chega)
  const s: string[] = [];
  if (caiDoisSeguidos(e.anos.map((a) => a.receita))) s.push('receita a cair 2 anos seguidos');
  const tq = trimestresEmQueda(e.trimestres);
  if (tq >= 2) s.push(`receita abaixo do ano anterior em ${tq} trimestres seguidos`);
  const m = e.anos.map((a) => a.margem_op).filter((x): x is number => x != null);
  if (m.length >= 2 && m[m.length - 1] - m[0] <= -0.03) s.push(`margem operacional ${((m[m.length - 1] - m[0]) * 100).toFixed(1).replace('.', ',')} pp`);
  if (caiDoisSeguidos(e.anos.map((a) => a.fcf_acao))) s.push('FCF por acção a cair 2 anos seguidos');
  if (e.roic != null && e.roic < 0.10) s.push(`ROIC de ${(e.roic * 100).toFixed(1).replace('.', ',')}%`);
  if (e.var_acoes != null && e.var_acoes > 0.02) s.push(`acções em circulação +${(e.var_acoes * 100).toFixed(1).replace('.', ',')}%/ano`);
  r.push({ n: 2, nome: 'Deterioração', estado: s.length >= 2 ? 'aplica' : s.length ? 'atencao' : 'ok', sinais: s,
    texto: s.length >= 2 ? 'Deterioração consistente: ' + s.join('; ') + '.' : s.length ? 'Sinal isolado (' + s[0] + '): não chega para vender.' : 'Sem sinais de deterioração.' });
  // 3. Excessivamente cara: so informacao
  r.push({ n: 3, nome: 'Muito cara', estado: e.categoria === 'muito cara' ? 'atencao' : 'ok',
    texto: e.categoria === 'muito cara' ? 'Muito cara face ao valor e aos múltiplos. Considerar reduzir, não vender tudo. O plano não vende por valuation: só informação.' : 'Categoria de preço: ' + (e.categoria ?? 'sem categoria') + '.' });
  // 4. Peso
  const pd = e.peso_directo, pt = e.peso_transparencia;
  r.push({ n: 4, nome: 'Peso', estado: pd > e.limite_directo ? 'aplica' : (pt ?? pd) > e.limite_empresa ? 'atencao' : 'ok',
    texto: pd > e.limite_directo ? `Posição directa de ${pd.toFixed(1).replace('.', ',')}%: aparar para ${e.limite_empresa}% na revisão.`
      : (pt ?? pd) > e.limite_empresa ? `${(pt ?? pd).toFixed(1).replace('.', ',')}% contando os ETF: não recebe aportes; não obriga a vender.`
      : `${(pt ?? pd).toFixed(1).replace('.', ',')}% da carteira, dentro do limite.` });
  // 5. Oportunidade objectivamente melhor (mesmos criterios, elegivel pelo plano)
  const melhores = candidatos.filter((c) => c.t !== e.ticker && c.score != null && e.score != null && c.score >= e.score && c.preco != null && e.preco != null &&
    c.preco >= e.preco + 2 && c.desconto != null && c.desconto >= 0.30 && !(techAcima && c.tech)).sort((a, b) => (b.preco! - a.preco!) || (b.score! - a.score!)).slice(0, 2);
  r.push({ n: 5, nome: 'Melhor alternativa', estado: melhores.length ? 'atencao' : 'ok',
    texto: melhores.length ? 'Melhor nos mesmos critérios e elegível pelo plano: ' + melhores.map((c) => `${c.t} (qualidade ${c.score}, ${c.categoria})`).join(', ') + '. Rodar tem custos (comissões; imposto não estimado).' : 'Nenhuma alternativa claramente melhor e elegível.' });
  const resultado = r.some((x) => x.estado === 'aplica') ? 'Rever' : r.some((x) => x.estado === 'atencao') ? 'Atenção' : 'Manter';
  return { regras: r, resultado };
}
