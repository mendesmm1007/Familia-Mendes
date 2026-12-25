// Pareamento de transferências entre contas próprias (Santander/Bankinter/
// Trade Republic) — porto de app/services/transferencias.py.
//
// A pesquisa de par corre sobre TODAS as categorias (excepto Dividendos/
// Reembolsos/Créditos) — "Transferências"/"Transferências para Terceiros"
// são o destino correcto para movimentos com TERCEIROS reais e não devem
// ser tratadas como candidatas a transferência interna só por estarem
// nesse "catch-all" (ver nota em app/services/transferencias.py). Só
// entram em 'pendente' transacções já categorizadas como "Transferências
// Internas" cujo par ainda não foi confirmado.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { emit } from '../../_shared/event_store.ts';
import { editar } from './transacoes.ts';

export const CONTAS_PROPRIAS = ['santander', 'bankinter', 'trade_republic', 'bpi'];
const TOLERANCIA_CENTIMOS = 5;
const TOLERANCIA_DIAS = 5;
const CATEGORIAS_EXCLUIR_BUSCA = ['Dividendos', 'Reembolsos', 'Créditos'];

// Nomes das contas próprias do utilizador — qualquer transferência de/para
// estes nomes é SEMPRE interna, mesmo sem par confirmado por valor+data.
// Formas como as contas do titular aparecem nos extractos (Santander, Bankinter, Trade
// Republic, BPI). Ha outras pessoas chamadas Alexandre: nunca usar so o primeiro nome.
// '50422508-' = deposito na XTB por transferencia (JP Morgan), confirmado no extracto da XTB.
const NOMES_PROPRIOS = ['alexandre manuel sao mig', 'alexandre manu', 'alexandre mendes', 'refirvo', 'refoco', 'reforco', 'p/ alex-', 'arx - alex', '50422508-',
  // o BPI corta o nome: reconhece-se pelo IBAN (Santander, Bankinter, Trade Republic, BPI)
  'pt50001800035847026102024', 'pt50026903910020597882989', 'pt50028600000081824251154', 'pt50001000006587492000126'];

function normalizar(s: string): string {
  return (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function eNomeProprio(descricao: string): boolean {
  const norm = normalizar(descricao);
  return NOMES_PROPRIOS.some((nome) => norm.includes(nome));
}

interface Cand {
  id: number; data: Date; valor: number; conta: string; categoria_id: number | null;
  estado_transferencia: string | null; descricao?: string;
}

function diffDias(a: Date, b: Date): number {
  return Math.round((new Date(a).getTime() - new Date(b).getTime()) / 86400000);
}

function score(cand: Cand, alvo: Cand): [number, number] {
  return [Math.abs(diffDias(cand.data, alvo.data)), Math.abs(Math.abs(cand.valor) - Math.abs(alvo.valor))];
}

function scoreIgual(a: [number, number], b: [number, number]): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

async function idCatTi(): Promise<number | null> {
  const [cat] = await sql<{ id: number }[]>`SELECT id FROM categorias WHERE nome = 'Transferências Internas' LIMIT 1`;
  return cat?.id ?? null;
}

export async function pairingAutomatico(): Promise<Response> {
  const catTiId = await idCatTi();
  if (!catTiId) return json({ pareados: 0, pendentes: 0, ambiguos: 0, confirmados_por_nome: 0, detalhe: [] });

  // So sao internas as transferencias com o nome do titular (regra do projecto). Essas
  // emparelham-se entre contas por valor e data; as que nao tem par vao para uma conta
  // propria fora da app (XTB, Revolut) e ficam internas na mesma. Transferencias de
  // terceiros nunca sao emparelhadas por valor: um debito permanente ou uma transferencia
  // de outra pessoa com o mesmo valor nao e um par (ex.: creche -80 no Bankinter vs +80
  // recebidos de terceiro no Santander).
  const candidatasRaw = await sql<Cand[]>`
    SELECT id, data, valor, conta, categoria_id, estado_transferencia, descricao FROM transacoes
    WHERE conta = ANY(${CONTAS_PROPRIAS}) AND transferencia_par_id IS NULL
      AND (estado_transferencia IS NULL OR estado_transferencia IN ('pendente', 'confirmada'))
  `;
  const idsExcluir = (await sql<{ id: number }[]>`
    SELECT id FROM categorias WHERE nome = ANY(${CATEGORIAS_EXCLUIR_BUSCA})`).map((c) => c.id);
  const candidatas: Cand[] = candidatasRaw.filter((t) => eNomeProprio(t.descricao ?? '') && !idsExcluir.includes(t.categoria_id as number));
  const idsCandidatas = new Set(candidatas.map((t) => t.id));
  // pendentes antigos que nao sao transferencias proprias deixam de o ser
  const idsLimparTerceiros = candidatasRaw.filter((t) => !idsCandidatas.has(t.id) && t.estado_transferencia === 'pendente').map((t) => t.id);

  const entradas = candidatas.filter((t) => t.valor > 0).sort((a, b) => new Date(a.data).getTime() - new Date(b.data).getTime());
  const saidasDisponiveis = new Map<number, Cand>(candidatas.filter((t) => t.valor < 0).map((t) => [t.id, t]));

  let pareados = 0, ambiguos = 0;
  const pendentes = 0;
  // deno-lint-ignore no-explicit-any
  const detalhe: any[] = [];
  const paraConfirmar: { entradaId: number; saidaId: number; dataIso: string; valorCent: number }[] = [];
  const paraPendente = new Set<number>();

  for (const e of entradas) {
    const janelaMin = new Date(e.data); janelaMin.setUTCDate(janelaMin.getUTCDate() - TOLERANCIA_DIAS);
    const janelaMax = new Date(e.data); janelaMax.setUTCDate(janelaMax.getUTCDate() + TOLERANCIA_DIAS);
    const candidatos = [...saidasDisponiveis.values()].filter((s) =>
      s.conta !== e.conta
      && new Date(s.data).getTime() >= janelaMin.getTime()
      && new Date(s.data).getTime() <= janelaMax.getTime()
      && Math.abs(Math.abs(s.valor) - e.valor) <= TOLERANCIA_CENTIMOS
    );

    if (!candidatos.length) continue; // sem par: conta propria fora da app (tratado abaixo)

    candidatos.sort((a, b) => {
      const sa = score(a, e), sb = score(b, e);
      return sa[0] - sb[0] || sa[1] - sb[1];
    });
    const melhor = candidatos[0];
    const scoreMelhor = score(melhor, e);
    const empatados = candidatos.filter((s) => scoreIgual(score(s, e), scoreMelhor));

    if (empatados.length > 1) {
      paraPendente.add(e.id);
      for (const s of empatados) paraPendente.add(s.id);
      ambiguos += 1;
      continue;
    }

    paraConfirmar.push({
      entradaId: e.id, saidaId: melhor.id,
      dataIso: new Date(e.data).toISOString().slice(0, 10), valorCent: e.valor,
    });
    saidasDisponiveis.delete(melhor.id);
    pareados += 1;
    detalhe.push({
      entrada_id: e.id, saida_id: melhor.id,
      data: new Date(e.data).toISOString().slice(0, 10), valor: e.valor / 100,
      conta_entrada: e.conta, conta_saida: melhor.conta,
    });
  }

  for (const { entradaId, saidaId } of paraConfirmar) {
    await sql`UPDATE transacoes SET categoria_id = ${catTiId}, transferencia_par_id = ${saidaId}, estado_transferencia = 'confirmada' WHERE id = ${entradaId}`;
    await sql`UPDATE transacoes SET categoria_id = ${catTiId}, transferencia_par_id = ${entradaId}, estado_transferencia = 'confirmada' WHERE id = ${saidaId}`;
  }
  for (const id of paraPendente) {
    await sql`UPDATE transacoes SET estado_transferencia = 'pendente' WHERE id = ${id}`;
  }
  // transferencias proprias sem par (conta propria fora da app): internas, confirmadas
  const semPar = candidatas.filter((t) => !paraConfirmar.some((p) => p.entradaId === t.id || p.saidaId === t.id) && !paraPendente.has(t.id)).map((t) => t.id);
  // uma categoria escolhida a mao (ex.: quotas em nome do titular) nunca e substituida
  if (semPar.length) await sql`UPDATE transacoes SET categoria_id = ${catTiId}, estado_transferencia = 'confirmada' WHERE id = ANY(${semPar})
    AND (categoria_id IS NULL OR categoria_id IN (SELECT id FROM categorias WHERE nome IN ('Transferências Internas', 'Transferências', 'Transferências para Terceiros')))`;
  if (idsLimparTerceiros.length) await sql`UPDATE transacoes SET estado_transferencia = NULL WHERE id = ANY(${idsLimparTerceiros})`;
  for (const { entradaId, saidaId, dataIso, valorCent } of paraConfirmar) {
    await emit('transferencia_par_estabelecida', {
      entrada_id: entradaId, saida_id: saidaId, valor_centimos: valorCent, data: dataIso,
    }, 'sistema', dataIso);
  }

  return json({ pareados, pendentes, ambiguos, confirmados_sem_par: semPar.length, detalhe });
}

export async function pairingManual(body: Record<string, unknown>): Promise<Response> {
  const transacaoId = Number(body.transacao_id);
  const parId = Number(body.par_id);
  if (!transacaoId || !parId) return erro('transacao_id e par_id são obrigatórios');

  const [t] = await sql<Cand[]>`SELECT id, data, valor, conta, categoria_id, estado_transferencia FROM transacoes WHERE id = ${transacaoId}`;
  const [p] = await sql<Cand[]>`SELECT id, data, valor, conta, categoria_id, estado_transferencia FROM transacoes WHERE id = ${parId}`;
  if (!t || !p) return erro('Transacções não encontradas', 404);
  if (!CONTAS_PROPRIAS.includes(t.conta) || !CONTAS_PROPRIAS.includes(p.conta) || t.conta === p.conta) {
    return erro('As duas transacções têm de ser em contas próprias diferentes');
  }
  if ((t.valor > 0) === (p.valor > 0)) return erro('As duas transacções têm de ter sinais opostos');

  const catTiId = await idCatTi();
  await sql`UPDATE transacoes SET categoria_id = ${catTiId}, transferencia_par_id = ${p.id}, estado_transferencia = 'confirmada' WHERE id = ${t.id}`;
  await sql`UPDATE transacoes SET categoria_id = ${catTiId}, transferencia_par_id = ${t.id}, estado_transferencia = 'confirmada' WHERE id = ${p.id}`;

  const dataIso = new Date(t.data).toISOString().slice(0, 10);
  const entradaId = t.valor > 0 ? t.id : p.id;
  const saidaId = t.valor > 0 ? p.id : t.id;
  await emit('transferencia_par_estabelecida', {
    entrada_id: entradaId, saida_id: saidaId, valor_centimos: Math.abs(t.valor), data: dataIso,
  }, 'manual', dataIso);

  const [tAtualizada] = await sql`SELECT * FROM transacoes WHERE id = ${t.id}`;
  const [pAtualizada] = await sql`SELECT * FROM transacoes WHERE id = ${p.id}`;
  return json({ transacao: tAtualizada, par: pAtualizada });
}

export async function rejeitar(body: Record<string, unknown>): Promise<Response> {
  const transacaoId = Number(body.transacao_id);
  const categoriaId = body.categoria_id ? Number(body.categoria_id) : null;
  if (!transacaoId) return erro('transacao_id é obrigatório');

  const [t] = await sql<{ id: number; transferencia_par_id: number | null; data: Date }[]>`
    SELECT id, transferencia_par_id, data FROM transacoes WHERE id = ${transacaoId}`;
  if (!t) return erro('Transacção não encontrada', 404);

  if (t.transferencia_par_id) {
    await sql`UPDATE transacoes SET transferencia_par_id = NULL WHERE id = ${t.transferencia_par_id}`;
  }
  if (categoriaId) {
    await sql`UPDATE transacoes SET transferencia_par_id = NULL, estado_transferencia = 'rejeitada', categoria_id = ${categoriaId} WHERE id = ${t.id}`;
  } else {
    await sql`UPDATE transacoes SET transferencia_par_id = NULL, estado_transferencia = 'rejeitada' WHERE id = ${t.id}`;
  }

  const dataIso = new Date(t.data).toISOString().slice(0, 10);
  await emit('transferencia_rejeitada', { transacao_id: t.id, categoria_id: categoriaId }, 'manual', dataIso);

  const [atualizada] = await sql`SELECT * FROM transacoes WHERE id = ${t.id}`;
  return json(atualizada);
}

export async function pendentes(): Promise<Response> {
  const lista = await sql<
    { id: number; data: Date; descricao: string; valor: number; conta: string; categoria_id: number | null; cat_nome: string | null; cat_cor: string | null; cat_icone: string | null }[]
  >`
    SELECT t.id, t.data, t.descricao, t.valor, t.conta, t.categoria_id,
           c.nome AS cat_nome, c.cor AS cat_cor, c.icone AS cat_icone
    FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
    WHERE t.conta = ANY(${CONTAS_PROPRIAS}) AND t.estado_transferencia = 'pendente'
    ORDER BY t.data DESC
  `;

  const resultado = [];
  for (const t of lista) {
    const janelaMin = new Date(t.data); janelaMin.setUTCDate(janelaMin.getUTCDate() - TOLERANCIA_DIAS * 3);
    const janelaMax = new Date(t.data); janelaMax.setUTCDate(janelaMax.getUTCDate() + TOLERANCIA_DIAS * 3);
    const iniIso = janelaMin.toISOString().slice(0, 10);
    const fimIso = janelaMax.toISOString().slice(0, 10);
    const candidatos = t.valor > 0
      ? await sql<Cand[]>`
          SELECT id, data, valor, conta, categoria_id, estado_transferencia FROM transacoes
          WHERE conta = ANY(${CONTAS_PROPRIAS}) AND conta != ${t.conta} AND id != ${t.id}
            AND data >= ${iniIso} AND data <= ${fimIso} AND valor < 0
        `
      : await sql<Cand[]>`
          SELECT id, data, valor, conta, categoria_id, estado_transferencia FROM transacoes
          WHERE conta = ANY(${CONTAS_PROPRIAS}) AND conta != ${t.conta} AND id != ${t.id}
            AND data >= ${iniIso} AND data <= ${fimIso} AND valor > 0
        `;
    candidatos.sort((a, b) => {
      const sa = score(a, t as unknown as Cand), sb = score(b, t as unknown as Cand);
      return sa[0] - sb[0] || sa[1] - sb[1];
    });
    resultado.push({
      id: t.id,
      data: new Date(t.data).toISOString().slice(0, 10),
      descricao: t.descricao,
      valor: t.valor,
      conta: t.conta,
      categoria_id: t.categoria_id,
      categoria_nome: t.cat_nome ?? null,
      categoria_cor: t.cat_cor ?? null,
      categoria_icone: t.cat_icone ?? null,
      sugestoes: candidatos.slice(0, 3).map((c) => ({
        id: c.id, data: new Date(c.data).toISOString().slice(0, 10), valor: c.valor, conta: c.conta,
      })),
    });
  }
  return json(resultado);
}

// ── Transferencias para pessoas sem motivo ──
// Ficam em "Transferências para Terceiros" ate o utilizador indicar o motivo (Prendas, Festas...).
// Opcional: nada muda se a lista for ignorada. Nao se aprende regra pelo nome da pessoa.
const CAT_TERCEIROS = 'Transferências para Terceiros';
const NAO_MOTIVO = ['Transferências Internas', 'Créditos', 'Empréstimos', 'Operações de Capital', CAT_TERCEIROS];

export function destinatario(descricao: string): string {
  const d = (descricao ?? '').replace(/\s+/g, ' ').trim();
  if (/XXXXX/i.test(d) || /MBWAY ENVIADA/i.test(d)) return 'MB Way (destinatário oculto)';
  const m = d.match(/P\/\s*(.+)$/i);
  if (!m) return d.replace(/[*\d-]{4,}.*$/, '').trim() || d;
  return m[1].split(/-E\d|-\d{5,}| - /i)[0].trim().toUpperCase();
}

export async function terceirosSemMotivo(): Promise<Response> {
  const rows = await sql<{ id: number; data: Date; descricao: string; valor: number; conta: string; notas: string | null }[]>`
    SELECT t.id, t.data, t.descricao, t.valor, t.conta, t.notas FROM transacoes t JOIN categorias c ON c.id = t.categoria_id
    WHERE c.nome = ${CAT_TERCEIROS} AND t.valor < 0 ORDER BY t.data DESC`;
  // Chave pelas 3 primeiras palavras: o mesmo nome aparece truncado de formas diferentes.
  const grupos = new Map<string, { nome: string; movimentos: { id: number; data: string; descricao: string; valor: number; conta: string; notas: string | null }[] }>();
  for (const t of rows) {
    const nome = destinatario(t.descricao);
    const k = nome.split(' ').slice(0, 3).join(' ');
    const g = grupos.get(k) ?? grupos.set(k, { nome, movimentos: [] }).get(k)!;
    if (nome.length > g.nome.length) g.nome = nome;
    g.movimentos.push({ id: t.id, data: new Date(t.data).toISOString().slice(0, 10), descricao: t.descricao, valor: t.valor / 100, conta: t.conta, notas: t.notas });
  }
  const lista = [...grupos.values()].map((g) => ({ ...g, total: Math.round(g.movimentos.reduce((a, x) => a + x.valor, 0) * 100) / 100 }))
    .sort((a, b) => a.total - b.total);
  return json({ n: rows.length, total: Math.round(rows.reduce((a, t) => a + t.valor, 0)) / 100, grupos: lista });
}

export async function motivoTerceiros(body: Record<string, unknown>): Promise<Response> {
  const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isInteger) : [];
  const catId = Number(body.categoria_id);
  if (!ids.length || !catId) return erro('ids e categoria_id obrigatorios');
  const [cat] = await sql<{ nome: string; tipo: string }[]>`SELECT nome, tipo FROM categorias WHERE id = ${catId}`;
  if (!cat || cat.tipo !== 'saida' || NAO_MOTIVO.includes(cat.nome)) return erro('Categoria invalida para motivo');
  const alvo = await sql<{ id: number }[]>`
    SELECT t.id FROM transacoes t JOIN categorias c ON c.id = t.categoria_id
    WHERE t.id = ANY(${ids}) AND c.nome = ${CAT_TERCEIROS} AND t.valor < 0`;
  for (const t of alvo) {
    const r = await editar(t.id, { categoria_id: catId });
    if (!r.ok) return erro(`Falhou a transaccao ${t.id}`, 500);
  }
  return json({ ok: true, alteradas: alvo.length });
}
