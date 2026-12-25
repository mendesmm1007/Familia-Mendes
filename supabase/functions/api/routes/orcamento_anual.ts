// Orcamento anual (formato empresarial): base = real do ano anterior anualizado, por categoria e rubrica;
// pressupostos, ajustes e estado em objetivos.orcamento_<ano>. Os calculos de cenario correm no cliente.
// Ao aprovar, os limites mensais vao para orcamentos_categoria (o separador Orcamento passa a segui-los).
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { eurToCentimos } from '../../_shared/money.ts';
import { dadosAnuais } from './relatorio_anual.ts';

// deno-lint-ignore no-explicit-any
type J = any;

const DIVIDA = ['Crédito Casa', 'Comissões Bancárias', 'Imposto Selo Cartão'];
const AMORTIZACAO = ['Empréstimos'];
export const DRIVERS_DEFEITO = { receitas: 2, inflacao: 2.5, corte_discricionario: 20, prestacao_casa: 1068, alvo_margem: 30 };

function rubrica(c: { nome: string; fixa: boolean; bloco: string }): string {
  if (DIVIDA.includes(c.nome)) return 'divida';
  if (AMORTIZACAO.includes(c.nome)) return 'amortizacao';
  if (c.fixa) return 'estrutura';
  if (c.bloco === 'Estilo de vida') return 'discricionario';
  return 'operacional';
}

async function lerPayload(ano: string): Promise<J> {
  const [r] = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = ${'orcamento_' + ano}`;
  try { return JSON.parse(r?.payload_json ?? '{}'); } catch (_) { return {}; }
}

export async function lerOrcamentoAnual(ano: string): Promise<Response> {
  if (!/^\d{4}$/.test(ano)) return erro('ano inválido', 400);
  const anoBase = String(Number(ano) - 1);
  const [base, real, p] = await Promise.all([dadosAnuais(anoBase), dadosAnuais(ano), lerPayload(ano)]);

  // Base: meses completos do ano anterior com dados (indices 12-23 da serie de 24 meses).
  const ixBase = [...Array(12).keys()].map((k) => k + 12)
    .filter((i) => base.movimentos[i] >= 20 && base.meses[i] < base.mes_actual);
  const n = ixBase.length;
  const soma = (a: number[]) => ixBase.reduce((s, i) => s + (a[i] || 0), 0);
  const anualizar = (v: number) => n ? v / n * 12 : 0;

  const categorias = base.categorias.map((c) => {
    const total = soma(c.valores);
    const vals = ixBase.map((i) => c.valores[i] || 0);
    const max = Math.max(0, ...vals);
    // Gasto concentrado num mes (condominio, IUC, seguro anual): repete-se no mesmo mes, sem anualizar.
    const pontual = total > 300 && max > 0.6 * total ? ixBase[vals.indexOf(max)] - 12 : null;
    return {
      id: c.id, nome: c.nome, cor: c.cor, rubrica: rubrica(c),
      real_base: Math.round(pontual != null ? total : anualizar(total)),
      mes_pontual: pontual,
    };
  }).filter((c) => c.id != null && c.real_base > 0).sort((a, b) => b.real_base - a.real_base);

  const realCat: Record<number, number[]> = {};
  for (const c of real.categorias) if (c.id != null) realCat[c.id] = c.valores.slice(12);

  return json({
    ano: Number(ano), ano_base: Number(anoBase), meses_base: n,
    receitas_base: Math.round(anualizar(soma(base.rendimento))),
    investido_base: Math.round(anualizar(soma(base.destino.investido))),
    amortizacoes_base: Math.round(soma(base.capital.saidas)),
    categorias,
    drivers: { ...DRIVERS_DEFEITO, ...(p.drivers ?? {}) },
    ajustes: p.ajustes ?? {},
    cenario: p.cenario ?? 'base',
    estado: p.estado ?? 'rascunho', versao: p.versao ?? 0, aprovado_em: p.aprovado_em ?? null,
    aprovado: p.aprovado ?? null,
    real: {
      meses: real.meses.slice(12), mes_actual: real.mes_actual,
      movimentos: real.movimentos.slice(12), receitas: real.rendimento.slice(12), categorias: realCat,
    },
  });
}

export async function gravarOrcamentoAnual(ano: string, b: J): Promise<Response> {
  if (!/^\d{4}$/.test(ano)) return erro('ano inválido', 400);
  const d = await lerPayload(ano);
  if (b.drivers && typeof b.drivers === 'object') {
    const dr: J = {};
    for (const k of Object.keys(DRIVERS_DEFEITO)) if (Number.isFinite(Number(b.drivers[k]))) dr[k] = Number(b.drivers[k]);
    d.drivers = { ...(d.drivers ?? {}), ...dr };
  }
  if (b.ajustes && typeof b.ajustes === 'object') {
    const aj: J = { ...(d.ajustes ?? {}) };
    for (const [k, v] of Object.entries(b.ajustes)) {
      if (v === null || v === '') delete aj[k];
      else if (Number.isFinite(Number(v)) && Number(v) >= 0) aj[k] = Math.round(Number(v));
    }
    d.ajustes = aj;
  }
  if (['conservador', 'base', 'optimista'].includes(b.cenario)) d.cenario = b.cenario;
  if (d.estado === 'aprovado' && (b.drivers || b.ajustes)) d.estado = 'rascunho';

  // Aprovar: limites mensais (12 valores em EUR por categoria) vao para orcamentos_categoria.
  if (b.aprovar === true && b.limites && typeof b.limites === 'object') {
    const linhas: { ano_mes: string; categoria_id: number; limite_centimos: number }[] = [];
    for (const [id, arr] of Object.entries(b.limites)) {
      if (!Array.isArray(arr) || arr.length !== 12 || !Number.isInteger(Number(id))) continue;
      arr.forEach((v, k) => linhas.push({
        ano_mes: `${ano}-${String(k + 1).padStart(2, '0')}`, categoria_id: Number(id),
        limite_centimos: eurToCentimos(Math.max(0, Number(v) || 0)),
      }));
    }
    if (linhas.length) {
      await sql`INSERT INTO orcamentos_categoria (ano_mes, categoria_id, limite_centimos, atualizado_em)
        SELECT m, c, l, NOW() FROM unnest(${linhas.map((l) => l.ano_mes)}::text[], ${linhas.map((l) => l.categoria_id)}::int[],
          ${linhas.map((l) => l.limite_centimos)}::int[]) AS x(m, c, l)
        ON CONFLICT (ano_mes, categoria_id) DO UPDATE SET limite_centimos = EXCLUDED.limite_centimos, atualizado_em = NOW()`;
    }
    d.estado = 'aprovado';
    d.versao = (d.versao ?? 0) + 1;
    d.aprovado_em = new Date().toISOString().slice(0, 10);
    d.aprovado = b.resumo && typeof b.resumo === 'object' ? b.resumo : null;
  }
  await sql`INSERT INTO objetivos (chave, payload_json) VALUES (${'orcamento_' + ano}, ${JSON.stringify(d)})
    ON CONFLICT (chave) DO UPDATE SET payload_json = EXCLUDED.payload_json`;
  return json({ ok: true, estado: d.estado ?? 'rascunho', versao: d.versao ?? 0 });
}
