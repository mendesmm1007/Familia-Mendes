// Raio-X da carteira (exposicao por sector e regiao, limites do plano, qualidade e preco) e revisao de posicoes
// (5 regras de venda). O score e a simulacao calculam-se no browser (app/static/js/raiox.js) com estes dados.
import { sql } from '../../_shared/db.ts';
import { json } from '../../_shared/http.ts';
import { yahooSymbol } from '../../_shared/market_data.ts';
import { quoteSummary } from '../../_shared/resultados.ts';
import { avaliarPosicao, type Candidato } from '../../_shared/revisao.ts';
import { EMPRESA, REGIOES_ETF, REGIOES_ETF_DATA, TECH_EMPRESAS, techDoActivo, tickerRadar } from '../../_shared/transparencia.ts';
import { desempenho } from './desempenho.ts';
import { pesosEtfActuais } from '../../_shared/transparencia_viva.ts';
import { fundamentais } from './fundamentais.ts';
import { PERFIL_ATIVO } from './analise.ts';

const VALIDADE_MS = 7 * 86400e3;
const EUROPA = ['Netherlands', 'France', 'Germany', 'Portugal', 'United Kingdom', 'Switzerland', 'Ireland', 'Spain', 'Italy', 'Sweden', 'Denmark', 'Belgium', 'Finland', 'Norway', 'Luxembourg', 'Austria', 'Jersey'];
const ASIA = ['Taiwan', 'Japan', 'China', 'South Korea', 'Korea', 'Hong Kong', 'Singapore', 'India'];
const regiaoDe = (pais: string | null) => !pais ? 'Outros' : pais === 'United States' ? 'EUA' : EUROPA.includes(pais) ? 'Europa' : ASIA.includes(pais) ? 'Ásia' : 'Outros';
const sectorChave = (s: string) => s.toLowerCase().replace('real estate', 'realestate').replace(/\s+/g, '_');

interface Perfil { sectores: Record<string, number>; regioes: Record<string, number>; holdings?: { simbolo: string; pct: number }[]; fonte: string; data: string }

async function perfis(simbolos: { chave: string; yahoo: string; etf: boolean }[]): Promise<Record<string, Perfil | null>> {
  await sql`CREATE TABLE IF NOT EXISTS perfil_activos (simbolo text PRIMARY KEY, dados jsonb NOT NULL, actualizado_em timestamptz NOT NULL DEFAULT now())`;
  await sql`ALTER TABLE perfil_activos ENABLE ROW LEVEL SECURITY`;
  const rows = await sql<{ simbolo: string; dados: Perfil; actualizado_em: Date }[]>`SELECT simbolo, dados, actualizado_em FROM perfil_activos`;
  const por = new Map(rows.map((r) => [r.simbolo, r]));
  const out: Record<string, Perfil | null> = {};
  const hoje = new Date().toISOString().slice(0, 10);
  const falta = simbolos.filter((s) => { const r = por.get(s.chave); return !r || Date.now() - new Date(r.actualizado_em).getTime() > VALIDADE_MS || (s.etf && !r.dados.holdings); });
  let i = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (i < falta.length) {
      const s = falta[i++];
      try {
        const r = await quoteSummary(s.yahoo, s.etf ? ['topHoldings'] : ['assetProfile']);
        let p: Perfil;
        if (s.etf) {
          const sec: Record<string, number> = {};
          for (const o of r.topHoldings?.sectorWeightings ?? []) for (const [k, v] of Object.entries(o)) sec[k] = Math.round(((v as { raw?: number })?.raw ?? 0) * 1000) / 10;
          const holdings = (r.topHoldings?.holdings ?? []).map((h: { symbol?: string; holdingPercent?: { raw?: number } }) => ({ simbolo: String(h.symbol ?? ''), pct: Math.round((h.holdingPercent?.raw ?? 0) * 10000) / 100 })).filter((h: { simbolo: string }) => h.simbolo);
          p = { sectores: sec, regioes: REGIOES_ETF[s.chave] ?? { Outros: 100 }, holdings, fonte: 'Yahoo (sectores e 10 maiores) · índice (regiões, ' + REGIOES_ETF_DATA + ')', data: hoje };
        } else {
          const a = r.assetProfile ?? {};
          p = { sectores: a.sector ? { [sectorChave(a.sector)]: 100 } : {}, regioes: { [regiaoDe(a.country ?? null)]: 100 }, fonte: 'Yahoo', data: hoje };
        }
        await sql`INSERT INTO perfil_activos (simbolo, dados) VALUES (${s.chave}, ${JSON.stringify(p)}::text::jsonb)
          ON CONFLICT (simbolo) DO UPDATE SET dados = EXCLUDED.dados, actualizado_em = now()`;
        por.set(s.chave, { simbolo: s.chave, dados: p, actualizado_em: new Date() });
      } catch (e) { console.error('perfil', s.chave, e); }
    }
  }));
  for (const s of simbolos) out[s.chave] = por.get(s.chave)?.dados ?? null;
  return out;
}

// deno-lint-ignore no-explicit-any
type J = any;

export async function raiox(): Promise<Response> {
  const [des, fund, ativos, [pl], ctxR, fichas, radarR] = await Promise.all([
    desempenho().then((r) => r.json() as Promise<J>),
    fundamentais(new URL('http://x/api/investimentos/fundamentais')).then((r) => r.json() as Promise<J>),
    sql<{ ticker: string; nome: string; yahoo_ticker: string | null }[]>`SELECT ticker, nome, yahoo_ticker FROM ativos`,
    sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'plano_investimento'`,
    sql<{ dados: J }[]>`SELECT dados FROM contexto_dados WHERE chave = 'empresas'`.catch(() => []),
    sql<{ ticker: string }[]>`SELECT ticker FROM acoes_observacao`.catch(() => []),
    sql<{ ficha: { ticker: string; nome: string; yahoo?: string; moeda?: string } }[]>`SELECT ficha FROM radar_empresas`,
  ]);
  if (des.vazio) return json({ vazio: true });
  let plano: J = {};
  try { plano = JSON.parse(pl?.payload_json ?? '{}'); } catch (_) { /* sem plano */ }
  const al = plano.alocacao ?? {};
  const total: number = des.meses?.length ? des.meses[des.meses.length - 1].valor : 0;
  const nomeAtivo = new Map(ativos.map((a) => [a.ticker, a]));
  const E: Record<string, J> = fund.empresas ?? {};
  const radar = radarR.map((r) => r.ficha);

  const posicoes = (des.composicao?.posicoes ?? []).map((p: J) => {
    const a = nomeAtivo.get(p.ticker);
    return { ticker: p.ticker, radar: tickerRadar(p.ticker), nome: a?.nome ?? p.ticker, grupo: p.grupo, peso: p.peso, valor: Math.round(p.peso / 100 * total * 100) / 100,
      tech: p.grupo === 'oferta' ? 0 : techDoActivo(p.ticker, PERFIL_ATIVO[p.ticker]), yahoo: yahooSymbol(p.ticker, a?.yahoo_ticker), etf: p.grupo === 'nucleo' || p.grupo === 'tematico' };
  });
  const P = await perfis([
    ...posicoes.map((p: J) => ({ chave: p.ticker, yahoo: p.yahoo, etf: p.etf })),
    ...radar.filter((r) => !posicoes.some((p: J) => p.radar === r.ticker)).map((r) => ({ chave: r.ticker, yahoo: r.yahoo ?? r.ticker, etf: false })),
  ]);

  const av = (t: string) => E[t]?.avaliacao ?? null;
  const universo = radar.map((r) => {
    const A = av(r.ticker), F = E[r.ticker];
    return { t: r.ticker, nome: r.nome, moeda: r.moeda ?? 'USD', preco: F?.actual?.preco ?? null, tech: TECH_EMPRESAS.has(r.ticker), perfil: P[r.ticker] ?? P[posicoes.find((p: J) => p.radar === r.ticker)?.ticker ?? ''] ?? null,
      score: A?.qualidade?.score ?? null, preco_valor: A?.preco?.valor ?? null, categoria: A?.preco?.categoria ?? null, desconto: A?.desconto ?? null, valor_justo: A?.valor_justo ?? null,
      grupo_sector: A?.grupo ?? null };
  });

  // Revisao de posicoes: so accoes individuais do universo.
  const ctx: J = ctxR[0]?.dados?.empresas ?? {};
  const comFicha = new Set(fichas.map((f) => f.ticker));
  const transp = new Map<string, number>((des.transparencia ?? []).map((t: J) => [t.empresa, t.total]));
  const techAcima = des.plano_limites?.tecnologia_max != null && des.plano_limites.tecnologia > des.plano_limites.tecnologia_max;
  const held = new Set(posicoes.map((p: J) => p.radar));
  const candidatos: Candidato[] = universo.filter((u) => !held.has(u.t)).map((u) => ({ t: u.t, nome: u.nome, score: u.score, preco: u.preco_valor, categoria: u.categoria, desconto: u.desconto, tech: u.tech }));
  const trims = await sql<{ ticker: string; dados: { fim: string; receita?: number } }[]>`SELECT ticker, dados FROM fundamentais_trimestrais ORDER BY ticker, fim`.catch(() => []);
  const revisao = posicoes.filter((p: J) => p.grupo === 'individual' && E[p.radar] && !E[p.radar].erro).map((p: J) => {
    const F = E[p.radar], A = F.avaliacao ?? {};
    const r = avaliarPosicao({
      ticker: p.radar, peso_directo: p.peso, peso_transparencia: transp.get(EMPRESA[p.ticker] ?? '') ?? null,
      score: A.qualidade?.score ?? null, preco: A.preco?.valor ?? null, categoria: A.preco?.categoria ?? null,
      roic: F.actual?.roic ?? null, var_acoes: F.actual?.var_acoes ?? null,
      anos: (F.historico ?? []).map((h: J) => ({ fim: h.fim, receita: h.receita, margem_op: h.margem_op, fcf_acao: h.fcf_acao })),
      trimestres: trims.filter((t) => t.ticker === p.radar).map((t) => t.dados),
      veredicto: ctx[p.radar]?.veredicto ?? null, tem_ficha: comFicha.has(p.radar),
      limite_directo: al.apara_acima_pct ?? 12, limite_empresa: al.max_por_empresa_pct ?? 10,
    }, candidatos, techAcima);
    return { ticker: p.radar, nome: p.nome, peso: p.peso, score: A.qualidade?.score ?? null, categoria: A.preco?.categoria ?? null, ...r };
  });

  const ap = plano.aportes ?? {};
  const hojeYm = new Date().toISOString().slice(0, 7);
  return json({
    total, liquidez: des.resumo?.liquidez ?? 0, posicoes: posicoes.map((p: J) => ({ ...p, perfil: P[p.ticker] ?? null })),
    universo, revisao, pesos_etf: (await pesosEtfActuais()).pesos, empresa_xtb: EMPRESA,
    limites: {
      max_empresas: al.max_empresas ?? 8, max_por_empresa_pct: al.max_por_empresa_pct ?? 10, apara_acima_pct: al.apara_acima_pct ?? 12,
      max_por_tema_pct: al.max_por_tema_pct ?? 25, tecnologia_max_pct: al.tecnologia_max_pct ?? 50, nucleo_max_pct: al.nucleo_max_pct ?? 40,
      temas: al.temas ?? {},
    },
    proximo_aporte: ap.temporario?.ate && ap.temporario.ate >= hojeYm ? ap.temporario.mensal : ap.mensal ?? 1000,
    revisao_anual: plano.revisao ?? null,
  });
}
