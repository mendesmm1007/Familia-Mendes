// Coach Financeiro IA — porto de app/services/coach.py.
// Nota: nesta fase usa metricas calculadas directamente (taxa poupanca, top
// despesas, fundo, FIRE). O racio Maslow/anomalias entra num lote posterior,
// quando esses servicos forem portados.
import { liquidezPropria } from '../../_shared/liquidez.ts';
import { sql } from '../../_shared/db.ts';
import { json, hojeISO } from '../../_shared/http.ts';
import { mesFinanceiroBounds, mesFinanceiroRotulo } from '../../_shared/periodo.ts';
import {
  carregarCatIds,
  isEntradaReal,
  isSaidaReal,
  type TransRow,
} from '../../_shared/regras.ts';
import { objetivoGet, projecaoFire } from './networth_fire.ts';

const MODEL = 'claude-haiku-4-5-20251001';

async function construirContexto(anoMes: string) {
  const [inicio, fim] = mesFinanceiroBounds(anoMes);
  const ids = await carregarCatIds();
  const trans = await sql<(TransRow & { cat_nome: string | null })[]>`
    SELECT t.valor, t.categoria_id, t.conta, t.estado_transferencia, c.nome AS cat_nome
    FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
    WHERE t.data >= ${inicio} AND t.data < ${fim}
  `;
  const entradas = trans.filter((t) => isEntradaReal(t, ids)).reduce((s, t) => s + t.valor, 0);
  const saidas = Math.abs(trans.filter((t) => isSaidaReal(t, ids)).reduce((s, t) => s + t.valor, 0));
  const taxa = entradas > 0 ? Math.round((entradas - saidas) / entradas * 1000) / 10 : null;

  const porCat = new Map<string, number>();
  for (const t of trans) {
    if (!isSaidaReal(t, ids)) continue;
    const nome = t.cat_nome ?? 'Sem categoria';
    porCat.set(nome, (porCat.get(nome) ?? 0) + Math.abs(t.valor));
  }
  const topDespesas = [...porCat.entries()]
    .sort((a, b) => b[1] - a[1]).slice(0, 4)
    .map(([categoria, c]) => ({ categoria, valor: c / 100 }));

  const fe = await objetivoGet('fundo_emergencia');
  const objetivoFE = Number(fe.meses ?? 6) * Number(fe.despesa_mensal ?? 0);
  const fundoPct = objetivoFE > 0
    ? Math.round(Math.min((await liquidezPropria()).propria / objetivoFE * 100, 100) * 10) / 10
    : null;

  let firePart: { anos: number | null; number: number | null } = { anos: null, number: null };
  try {
    const f = projecaoFire(await objetivoGet('fire'));
    firePart = { anos: f.anos_para_fi, number: f.fire_number };
  } catch (_) { /* ignore */ }

  return {
    mes: anoMes,
    rendimento: entradas / 100,
    despesa: saidas / 100,
    taxa_poupanca_pct: taxa,
    top_despesas: topDespesas,
    fundo_emergencia_pct: fundoPct,
    fire_anos_para_fi: firePart.anos,
    fire_number: firePart.number,
  };
}

// deno-lint-ignore no-explicit-any
function heuristica(ctx: any): string {
  const linhas: string[] = [];
  if (!ctx.rendimento) {
    return 'Ainda não há rendimentos registados neste mês. Importa ou regista as entradas para o coach poder analisar.';
  }
  const taxa = ctx.taxa_poupanca_pct;
  if (taxa !== null) {
    if (taxa < 0) linhas.push(`Estás a gastar mais do que recebes este mês (taxa de poupança ${Math.round(taxa)}%). Prioridade imediata: travar despesas variáveis.`);
    else if (taxa < 10) linhas.push(`Taxa de poupança em ${Math.round(taxa)}% — muito abaixo dos 20% recomendados. Identifica a maior despesa variável e corta primeiro aí.`);
    else if (taxa < 20) linhas.push(`Taxa de poupança em ${Math.round(taxa)}% — abaixo dos 20%. Pequeno ajuste nas despesas discricionárias chega.`);
    else linhas.push(`Boa taxa de poupança (${Math.round(taxa)}%). Canaliza o excedente para investir em vez de deixar parado.`);
  }
  if (ctx.top_despesas?.length) {
    const t = ctx.top_despesas[0];
    linhas.push(`A maior fatia de despesa é ${t.categoria} (€${Math.round(t.valor)}). É aqui que um corte tem maior impacto.`);
  }
  if (ctx.fundo_emergencia_pct !== null && ctx.fundo_emergencia_pct < 100) {
    linhas.push(`Fundo de emergência a ${Math.round(ctx.fundo_emergencia_pct)}% — prioriza completar antes de investimento extra.`);
  }
  if (ctx.fire_anos_para_fi !== null) {
    linhas.push(`Ao ritmo actual atinges independência financeira em ~${ctx.fire_anos_para_fi} anos. Aumentar a contribuição anual encurta isto.`);
  }
  return linhas.length ? linhas.join(' ') : 'Sem dados suficientes para análise este mês.';
}

export async function gerarCoach(anoMes: string | null): Promise<Response> {
  const mes = anoMes ?? mesFinanceiroRotulo(hojeISO());
  const ctx = await construirContexto(mes);
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return json({ texto: heuristica(ctx), fonte: 'heuristica', contexto: ctx });
  try {
    const system =
      'És um coach de finanças pessoais português, directo e prático. ' +
      'Recebes métricas reais e escreves 4-6 frases accionáveis em PT-PT. ' +
      'Sem emojis, sem rodeios. Aponta 1-2 alavancas concretas com números. ' +
      'Cruza taxa de poupança, top despesas, fundo de emergência e FIRE. Tom firme mas construtivo.';
    const user = `Métricas do mês ${mes}:\n\n\`\`\`json\n${JSON.stringify(ctx, null, 2)}\n\`\`\`\n\nEscreve o conselho (4-6 frases, PT-PT).`;
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: Deno.env.get('ANTHROPIC_MODEL') || MODEL,
        max_tokens: 350,
        system,
        messages: [{ role: 'user', content: user }],
      }),
    });
    if (!resp.ok) throw new Error(`Anthropic ${resp.status}`);
    const data = await resp.json();
    const texto = (data.content?.[0]?.text ?? '').trim();
    return json({ texto, fonte: 'ia', contexto: ctx });
  } catch (e) {
    return json({ texto: heuristica(ctx), fonte: 'heuristica', aviso: String(e).slice(0, 120), contexto: ctx });
  }
}
