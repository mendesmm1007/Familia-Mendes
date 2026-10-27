// Narrativa mensal IA (cache por hash) — porto de narrativa.py.
import { sql } from '../../_shared/db.ts';
import { json, hojeISO } from '../../_shared/http.ts';
import { mesFinanceiroBounds, mesFinanceiroRotulo } from '../../_shared/periodo.ts';
import { dadosAnomalias } from './financas.ts';
import { calcRecorrencias } from './forecast.ts';
import { carregarCatIds, isEntradaReal } from '../../_shared/regras.ts';
import { EMPREGADA_MENSAL_CENTIMOS, catsEmpregada, mesesComEmpregada, moverParaEmpregada } from '../../_shared/empregada.ts';

const MODEL = 'claude-haiku-4-5-20251001';

async function catId(nome: string): Promise<number | null> {
  const r = await sql<{ id: number }[]>`SELECT id FROM categorias WHERE nome = ${nome} LIMIT 1`;
  return r[0]?.id ?? null;
}

async function construirContexto(anoMes: string) {
  const [ini, fim] = mesFinanceiroBounds(anoMes);
  const catTi = await catId('Transferências Internas');
  const catCred = await catId('Créditos');
  const ids = await carregarCatIds();
  const trans = await sql<{ valor: number; categoria_id: number | null; conta: string; estado_transferencia: string | null; cat_nome: string | null }[]>`
    SELECT t.valor, t.categoria_id, t.conta, t.estado_transferencia, c.nome AS cat_nome
    FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
    WHERE t.data >= ${ini} AND t.data < ${fim}`;
  const entradas = trans.filter((t) => isEntradaReal(t, ids)).reduce((s, t) => s + t.valor, 0);
  const saidas = -trans.filter((t) => t.valor < 0 && t.categoria_id !== catTi && t.categoria_id !== catCred && t.estado_transferencia !== 'pendente').reduce((s, t) => s + t.valor, 0);
  const taxa = entradas > 0 ? Math.round((entradas - saidas) / entradas * 1000) / 10 : null;

  const porCat = new Map<string, number>();
  for (const t of trans) {
    if (t.valor >= 0 || t.categoria_id === catTi || t.categoria_id === catCred) continue;
    const nome = t.cat_nome ?? 'Sem categoria';
    porCat.set(nome, (porCat.get(nome) ?? 0) + Math.abs(t.valor));
  }
  const ce = await catsEmpregada();
  if (ce) moverParaEmpregada(porCat, ce.levantamentos.nome, ce.empregada.nome, EMPREGADA_MENSAL_CENTIMOS * mesesComEmpregada(ini, fim));
  const topCategorias = [...porCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([nome, c]) => ({ nome, valor: c / 100 }));

  const anom = await dadosAnomalias(6);
  const rec = await calcRecorrencias(12);
  const hoje = hojeISO();
  const subs = rec.filter((r) => {
    const dias = Math.round((new Date(hoje + 'T00:00:00Z').getTime() - new Date(r.ultimo_movimento + 'T00:00:00Z').getTime()) / 86400000);
    return dias <= 60 && r.valor_medio_centimos <= 10000;
  });
  const subsMensal = subs.reduce((s, r) => s + r.valor_medio_centimos, 0);

  return {
    mes: anoMes, entradas: entradas / 100, saidas: saidas / 100, savings_rate_actual: taxa,
    top_categorias: topCategorias,
    anomalias: anom.slice(0, 5).map((x) => ({ categoria: x.categoria_nome, gasto: x.gasto_actual, media: x.media, z_score: x.z_score })),
    subscricoes: { total: subs.length, mensal: subsMensal / 100 },
  };
}

async function sha256(s: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function narrativaMes(url: URL): Promise<Response> {
  const anoMes = url.searchParams.get('mes') ?? mesFinanceiroRotulo(hojeISO());
  const forcar = url.searchParams.get('forcar') === '1';
  const ctx = await construirContexto(anoMes);
  const hash = await sha256(JSON.stringify(ctx));

  if (!forcar) {
    const [ex] = await sql<{ texto: string; modelo: string; contexto_hash: string; gerada_em: Date }[]>`
      SELECT texto, modelo, contexto_hash, gerada_em FROM narrativas_mensais WHERE ano_mes = ${anoMes} LIMIT 1`;
    if (ex && ex.contexto_hash === hash) {
      return json({ texto: ex.texto, cached: true, modelo: ex.modelo, gerada_em: new Date(ex.gerada_em).toISOString() });
    }
  }

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return json({ erro: 'ANTHROPIC_API_KEY não configurada', texto: null });

  const system = `És um gestor profissional de finanças pessoais. Recebes métricas reais e escreves uma narrativa accionável de 4-6 frases sobre o mês em PT-PT. Tom directo, profissional, sem rodeios. SEM emojis. Aponta padrões concretos (números) e UMA alavanca clara. Compara com a média quando relevante. Se houver anomalia grave, sinaliza.`;
  const user = `Métricas do mês ${anoMes}:\n\n\`\`\`json\n${JSON.stringify(ctx, null, 2)}\n\`\`\`\n\nEscreve a narrativa (4-6 frases, PT-PT).`;

  let texto: string;
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: Deno.env.get('ANTHROPIC_MODEL') || MODEL, max_tokens: 400, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: user }] }),
    });
    if (!resp.ok) return json({ erro: `Claude ${resp.status}`, texto: null });
    const data = await resp.json();
    texto = (data.content?.[0]?.text ?? '').trim();
  } catch (e) {
    return json({ erro: String(e).slice(0, 150), texto: null });
  }

  await sql`
    INSERT INTO narrativas_mensais (ano_mes, texto, modelo, contexto_hash, gerada_em)
    VALUES (${anoMes}, ${texto}, ${MODEL}, ${hash}, NOW())
    ON CONFLICT (ano_mes) DO UPDATE SET texto = ${texto}, modelo = ${MODEL}, contexto_hash = ${hash}, gerada_em = NOW()`;

  return json({ texto, cached: false, modelo: MODEL, gerada_em: hojeISO() });
}
