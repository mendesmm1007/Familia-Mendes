// Módulo Casa: inventário, receitas, plano de refeições e lista de compras.
// Porto de app/routes/api.py (endpoints /casa/*) + app/services/casa.py.
import { sql } from '../../_shared/db.ts';
import { json, erro, boundsMes } from '../../_shared/http.ts';
import { lerPreferencias, precosMaisBaratos, chavePreco, custoCentimos, type Preferencias } from './casa_plano.ts';

interface ItemInventarioRow {
  id: number; local: string; categoria: string; artigo: string;
  quantidade: number; unidade: string; quantidade_minima: number | null; estado: string; notas: string | null;
  atualizado_em: string;
}

// Espelha ItemInventario.calcular_estado() do Flask — quando há mínimo definido, o estado
// deixa de ser manual e passa a calcular-se a partir da quantidade actual.
function calcularEstado(quantidade: number, quantidadeMinima: number | null, estadoManual: string): string {
  if (quantidadeMinima === null) return estadoManual;
  if (quantidade <= 0) return 'Em falta';
  if (quantidade <= quantidadeMinima) return 'Repor';
  return 'OK';
}

function dictInventario(i: ItemInventarioRow) {
  return {
    id: i.id, local: i.local, categoria: i.categoria, artigo: i.artigo,
    quantidade: i.quantidade, unidade: i.unidade, quantidade_minima: i.quantidade_minima,
    estado: calcularEstado(i.quantidade, i.quantidade_minima, i.estado), notas: i.notas,
    atualizado_em: i.atualizado_em,
  };
}

// ── Inventário ──────────────────────────────────────

export async function inventarioListar(): Promise<Response> {
  const itens = await sql<ItemInventarioRow[]>`
    SELECT * FROM itens_inventario ORDER BY local, categoria, artigo`;
  return json(itens.map(dictInventario));
}

export async function inventarioCriar(body: Record<string, unknown>): Promise<Response> {
  const artigo = (body.artigo as string ?? '').trim();
  const local = (body.local as string ?? '').trim();
  if (!artigo || !local) return erro('Artigo e local são obrigatórios.');
  const categoria = (body.categoria as string) ?? 'Outros';
  const quantidade = Number(body.quantidade ?? 0);
  const unidade = (body.unidade as string) ?? 'un.';
  const quantidadeMinima = body.quantidade_minima !== undefined && body.quantidade_minima !== null && body.quantidade_minima !== ''
    ? Number(body.quantidade_minima) : null;
  const estadoManual = (body.estado as string) ?? 'OK';
  const estado = calcularEstado(quantidade, quantidadeMinima, estadoManual);
  const notas = (body.notas as string | null) ?? null;
  const [item] = await sql<ItemInventarioRow[]>`
    INSERT INTO itens_inventario (local, categoria, artigo, quantidade, unidade, quantidade_minima, estado, notas, atualizado_em)
    VALUES (${local}, ${categoria}, ${artigo}, ${quantidade}, ${unidade}, ${quantidadeMinima}, ${estado}, ${notas}, NOW())
    RETURNING *`;
  return json(dictInventario(item));
}

export async function inventarioEditar(id: number, body: Record<string, unknown>): Promise<Response> {
  const [existente] = await sql<ItemInventarioRow[]>`SELECT * FROM itens_inventario WHERE id = ${id}`;
  if (!existente) return erro('Artigo não encontrado.', 404);
  const local = (body.local as string) ?? existente.local;
  const categoria = (body.categoria as string) ?? existente.categoria;
  const artigo = (body.artigo as string) ?? existente.artigo;
  const unidade = (body.unidade as string) ?? existente.unidade;
  const estadoManual = (body.estado as string) ?? existente.estado;
  const notas = body.notas !== undefined ? (body.notas as string | null) : existente.notas;
  const quantidade = body.quantidade !== undefined ? Number(body.quantidade) : existente.quantidade;
  const quantidadeMinima = body.quantidade_minima !== undefined
    ? (body.quantidade_minima !== null && body.quantidade_minima !== '' ? Number(body.quantidade_minima) : null)
    : existente.quantidade_minima;
  const estado = calcularEstado(quantidade, quantidadeMinima, estadoManual);
  const [item] = await sql<ItemInventarioRow[]>`
    UPDATE itens_inventario SET local=${local}, categoria=${categoria}, artigo=${artigo},
      quantidade=${quantidade}, unidade=${unidade}, quantidade_minima=${quantidadeMinima}, estado=${estado},
      notas=${notas}, atualizado_em=NOW()
    WHERE id = ${id} RETURNING *`;
  return json(dictInventario(item));
}

export async function inventarioApagar(id: number): Promise<Response> {
  await sql`DELETE FROM itens_inventario WHERE id = ${id}`;
  return json({ ok: true });
}

// ── Receitas ─────────────────────────────────────────

interface ReceitaRow {
  id: number; nome: string; acompanhamento: string | null; porcoes_base: number; notas: string | null;
  link_cookidoo: string | null; passos?: string | null;
}
interface IngredienteRow { id: number; receita_id: number; nome: string; quantidade: number; unidade: string }

async function dictReceita(r: ReceitaRow) {
  const ingredientes = await sql<IngredienteRow[]>`
    SELECT * FROM receita_ingredientes WHERE receita_id = ${r.id} ORDER BY id`;
  return {
    id: r.id, nome: r.nome, acompanhamento: r.acompanhamento, porcoes_base: r.porcoes_base, notas: r.notas,
    link_cookidoo: r.link_cookidoo, tem_passos: Boolean(r.passos),
    ingredientes: ingredientes.map((i) => ({ id: i.id, nome: i.nome, quantidade: i.quantidade, unidade: i.unidade })),
  };
}

export async function receitasListar(): Promise<Response> {
  const receitas = await sql<ReceitaRow[]>`SELECT * FROM receitas ORDER BY nome`;
  return json(await Promise.all(receitas.map(dictReceita)));
}

interface IngredienteInput { nome?: string; quantidade?: number; unidade?: string }

export async function receitasCriar(body: Record<string, unknown>): Promise<Response> {
  const nome = (body.nome as string ?? '').trim();
  if (!nome) return erro('Nome da receita é obrigatório.');
  const porcoesBase = Number(body.porcoes_base ?? 2);
  const acompanhamento = (body.acompanhamento as string | null) ?? null;
  const notas = (body.notas as string | null) ?? null;
  const linkCookidoo = (body.link_cookidoo as string | null) ?? null;
  const [receita] = await sql<ReceitaRow[]>`
    INSERT INTO receitas (nome, acompanhamento, porcoes_base, notas, link_cookidoo, criado_em)
    VALUES (${nome}, ${acompanhamento}, ${porcoesBase}, ${notas}, ${linkCookidoo}, NOW())
    RETURNING *`;
  const ingredientes = (body.ingredientes as IngredienteInput[] | undefined) ?? [];
  for (const ing of ingredientes) {
    if (!ing.nome) continue;
    await sql`INSERT INTO receita_ingredientes (receita_id, nome, quantidade, unidade)
      VALUES (${receita.id}, ${ing.nome}, ${Number(ing.quantidade ?? 0)}, ${ing.unidade ?? 'un.'})`;
  }
  return json(await dictReceita(receita));
}

export async function receitasEditar(id: number, body: Record<string, unknown>): Promise<Response> {
  const [existente] = await sql<ReceitaRow[]>`SELECT * FROM receitas WHERE id = ${id}`;
  if (!existente) return erro('Receita não encontrada.', 404);
  const nome = (body.nome as string) ?? existente.nome;
  const porcoesBase = body.porcoes_base !== undefined ? Number(body.porcoes_base) : existente.porcoes_base;
  const acompanhamento = body.acompanhamento !== undefined ? (body.acompanhamento as string | null) : existente.acompanhamento;
  const notas = body.notas !== undefined ? (body.notas as string | null) : existente.notas;
  const linkCookidoo = body.link_cookidoo !== undefined ? (body.link_cookidoo as string | null) : existente.link_cookidoo;
  const [receita] = await sql<ReceitaRow[]>`
    UPDATE receitas SET nome=${nome}, acompanhamento=${acompanhamento}, porcoes_base=${porcoesBase}, notas=${notas},
      link_cookidoo=${linkCookidoo}
    WHERE id = ${id} RETURNING *`;
  if (body.ingredientes !== undefined) {
    await sql`DELETE FROM receita_ingredientes WHERE receita_id = ${id}`;
    for (const ing of body.ingredientes as IngredienteInput[]) {
      if (!ing.nome) continue;
      await sql`INSERT INTO receita_ingredientes (receita_id, nome, quantidade, unidade)
        VALUES (${id}, ${ing.nome}, ${Number(ing.quantidade ?? 0)}, ${ing.unidade ?? 'un.'})`;
    }
  }
  return json(await dictReceita(receita));
}

export async function receitasApagar(id: number): Promise<Response> {
  await sql`DELETE FROM receita_ingredientes WHERE receita_id = ${id}`;
  await sql`DELETE FROM refeicoes_planeadas WHERE receita_id = ${id}`;
  await sql`DELETE FROM receitas WHERE id = ${id}`;
  return json({ ok: true });
}

// ── Plano de refeições ───────────────────────────────

interface RefeicaoRow {
  id: number; data: string | Date; tipo: string; receita_id: number | null;
  nome_livre: string | null; porcoes: number; receita_nome: string | null;
  receita_acompanhamento: string | null; receita_link_cookidoo: string | null;
}

// O driver postgres.js devolve colunas DATE como objecto Date (não string) — normaliza
// sempre para "AAAA-MM-DD" para o calendário do frontend conseguir comparar por igualdade.
function dataISO(d: string | Date): string {
  return typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10);
}

function dictRefeicao(r: RefeicaoRow) {
  return {
    id: r.id, data: dataISO(r.data), tipo: r.tipo, receita_id: r.receita_id,
    receita_nome: r.receita_nome, receita_acompanhamento: r.receita_acompanhamento,
    receita_link_cookidoo: r.receita_link_cookidoo,
    nome_livre: r.nome_livre, porcoes: r.porcoes,
  };
}

export async function refeicoesListar(url: URL): Promise<Response> {
  const mes = url.searchParams.get('mes');
  let refeicoes: RefeicaoRow[];
  if (mes) {
    const [ano, mm] = mes.split('-').map(Number);
    const [inicio, fim] = boundsMes(ano, mm);
    refeicoes = await sql<RefeicaoRow[]>`
      SELECT rp.*, r.nome AS receita_nome, r.acompanhamento AS receita_acompanhamento, r.link_cookidoo AS receita_link_cookidoo
      FROM refeicoes_planeadas rp
      LEFT JOIN receitas r ON r.id = rp.receita_id
      WHERE rp.data >= ${inicio} AND rp.data < ${fim}
      ORDER BY rp.data, rp.tipo`;
  } else {
    refeicoes = await sql<RefeicaoRow[]>`
      SELECT rp.*, r.nome AS receita_nome, r.acompanhamento AS receita_acompanhamento, r.link_cookidoo AS receita_link_cookidoo
      FROM refeicoes_planeadas rp
      LEFT JOIN receitas r ON r.id = rp.receita_id
      ORDER BY rp.data, rp.tipo`;
  }
  return json(refeicoes.map(dictRefeicao));
}

type ReceitaInfo = { nome: string; acompanhamento: string | null; link_cookidoo: string | null };

export async function refeicoesCriar(body: Record<string, unknown>): Promise<Response> {
  const data = body.data as string;
  const tipo = body.tipo as string;
  if (!data || !tipo) return erro('Data e tipo são obrigatórios.');
  const receitaId = body.receita_id ? Number(body.receita_id) : null;
  const nomeLivre = (body.nome_livre as string | null) ?? null;
  const porcoes = Number(body.porcoes ?? 2);
  const [refeicao] = await sql<Omit<RefeicaoRow, 'receita_nome' | 'receita_acompanhamento' | 'receita_link_cookidoo'>[]>`
    INSERT INTO refeicoes_planeadas (data, tipo, receita_id, nome_livre, porcoes)
    VALUES (${data}, ${tipo}, ${receitaId}, ${nomeLivre}, ${porcoes}) RETURNING *`;
  const receitaInfo = receitaId
    ? (await sql<ReceitaInfo[]>`SELECT nome, acompanhamento, link_cookidoo FROM receitas WHERE id = ${receitaId}`)[0]
    : undefined;
  return json(dictRefeicao({
    ...refeicao, receita_nome: receitaInfo?.nome ?? null,
    receita_acompanhamento: receitaInfo?.acompanhamento ?? null, receita_link_cookidoo: receitaInfo?.link_cookidoo ?? null,
  }));
}

export async function refeicoesEditar(id: number, body: Record<string, unknown>): Promise<Response> {
  const [existente] = await sql<Omit<RefeicaoRow, 'receita_nome' | 'receita_acompanhamento' | 'receita_link_cookidoo'>[]>`SELECT * FROM refeicoes_planeadas WHERE id = ${id}`;
  if (!existente) return erro('Refeição não encontrada.', 404);
  const data = (body.data as string) ?? existente.data;
  const tipo = (body.tipo as string) ?? existente.tipo;
  const receitaId = body.receita_id !== undefined ? (body.receita_id ? Number(body.receita_id) : null) : existente.receita_id;
  const nomeLivre = body.nome_livre !== undefined ? (body.nome_livre as string | null) : existente.nome_livre;
  const porcoes = body.porcoes !== undefined ? Number(body.porcoes) : existente.porcoes;
  const [refeicao] = await sql<Omit<RefeicaoRow, 'receita_nome' | 'receita_acompanhamento' | 'receita_link_cookidoo'>[]>`
    UPDATE refeicoes_planeadas SET data=${data}, tipo=${tipo}, receita_id=${receitaId},
      nome_livre=${nomeLivre}, porcoes=${porcoes} WHERE id = ${id} RETURNING *`;
  const receitaInfo = receitaId
    ? (await sql<ReceitaInfo[]>`SELECT nome, acompanhamento, link_cookidoo FROM receitas WHERE id = ${receitaId}`)[0]
    : undefined;
  return json(dictRefeicao({
    ...refeicao, receita_nome: receitaInfo?.nome ?? null,
    receita_acompanhamento: receitaInfo?.acompanhamento ?? null, receita_link_cookidoo: receitaInfo?.link_cookidoo ?? null,
  }));
}

export async function refeicoesApagar(id: number): Promise<Response> {
  await sql`DELETE FROM refeicoes_planeadas WHERE id = ${id}`;
  return json({ ok: true });
}

// ── Lista de compras ─────────────────────────────────

interface ItemCompraRow {
  id: number; nome: string; categoria: string | null; quantidade: number;
  unidade: string | null; origem: string; comprado: boolean; comprado_em: string | null;
}

type CachePrecos = Awaited<ReturnType<typeof precosMaisBaratos>>;

function dictCompra(i: ItemCompraRow, precos?: CachePrecos) {
  const termo = chavePreco(i.nome, i.unidade ?? 'un.');
  const p = precos?.melhor.get(termo);
  const c = custoCentimos(p, Number(i.quantidade));
  const porSupermercado = [...(precos?.porSm ?? new Map()).entries()].map(([sm, cache]) => {
    const cs = custoCentimos(cache.get(termo), Number(i.quantidade));
    return { supermercado: sm, custo: cs != null ? cs / 100 : null };
  });
  return {
    id: i.id, nome: i.nome, categoria: i.categoria, quantidade: i.quantidade,
    unidade: i.unidade, origem: i.origem, comprado: Boolean(i.comprado), comprado_em: i.comprado_em,
    custo: c != null ? c / 100 : null, produto: p?.produto ?? null, url: p?.url ?? null,
    preco_embalagem: p?.preco_centimos != null ? p.preco_centimos / 100 : null, fonte_preco: p?.fonte ?? null,
    supermercado: p?.supermercado ?? null, precos: porSupermercado,
  };
}

async function precosActuais(): Promise<CachePrecos | undefined> {
  const prefs = await lerPreferencias();
  return prefs.supermercados.length ? await precosMaisBaratos(prefs.supermercados) : undefined;
}

function chave(nome: string, unidade: string | null): string {
  return nome.trim().toLowerCase() + '|' + (unidade ?? '').trim().toLowerCase();
}

export async function comprasListar(): Promise<Response> {
  const itens = await sql<ItemCompraRow[]>`
    SELECT * FROM itens_lista_compras ORDER BY comprado ASC, categoria ASC NULLS LAST, nome ASC`;
  const precos = await precosActuais();
  return json(itens.map((i) => dictCompra(i, precos)));
}

// ── Plano de refeições com IA (Bimby TM6) ────────────

const MODEL_PLANO = 'claude-haiku-4-5-20251001';
const PRECO_HAIKU_INPUT_PER_MTOK = 1.0;
const PRECO_HAIKU_OUTPUT_PER_MTOK = 5.0;

function systemPlano(p: Preferencias): string {
  const lista = (v: string[], vazio: string) => (v.length ? v.join(', ') : vazio);
  const refeicoesSemana = 14;
  const alvo = p.orcamento_semanal > 0 ? (p.orcamento_semanal / refeicoesSemana).toFixed(2) : null;
  return `És um assistente de planeamento de refeições para uma família de ${p.pessoas} pessoa(s) em Portugal.
Equipamentos disponíveis na cozinha: ${lista(p.equipamentos, 'fogão e forno')}. Sugere só pratos confeccionáveis com eles.
Supermercados habituais: ${p.supermercados.length ? p.supermercados.join(', ') : 'não indicado'}.
Estilo pretendido: ${lista(p.estilos, 'variado')}.
Restrições alimentares: ${lista(p.restricoes, 'nenhuma')}. Alergias (NUNCA usar): ${lista(p.alergias, 'nenhuma')}.
Proteínas preferidas: ${lista(p.proteinas, 'qualquer')}. Ingredientes bloqueados (NUNCA usar): ${lista(p.bloqueados, 'nenhum')}.
${alvo ? `Orçamento: ${p.orcamento_semanal.toFixed(2)} € por semana, cerca de ${alvo} € por refeição para toda a família. Prefere ingredientes da época e baratos, e reaproveita ingredientes entre dias seguidos para não sobrar.` : ''}

REGRAS:
- Prioriza receitas que aproveitem o que já existe no inventário fornecido, sobretudo em maior quantidade e o
  que já está pronto a comer (categoria "Refeições cozinhadas"). Artigos com estado "Repor" ou "Em falta" estão
  a acabar: evita depender deles.
- Varia proteínas e tipos de prato ao longo da semana (não repetir o mesmo prato mais que 1x em 7 dias).
- Porções base = ${p.pessoas}.
- Ingredientes com nomes simples de supermercado (ex: "cebola", "peito de frango", "arroz agulha") e quantidades
  realistas; usa g, kg, ml, l ou un. (usa as unidades do inventário quando o ingrediente lá existir).
- SEM emojis, sem texto fora do JSON pedido.`;
}

function diasDoMes(ano: number, mes: number): number {
  return new Date(ano, mes, 0).getDate();
}

function formatarData(ano: number, mes: number, dia: number): string {
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

interface SlotVazio { data: string; tipo: string }

async function slotsVazios(ano: number, mes: number): Promise<SlotVazio[]> {
  const hoje = new Date().toISOString().slice(0, 10);
  const ultimoDia = formatarData(ano, mes, diasDoMes(ano, mes));
  const primeiroDiaMes = formatarData(ano, mes, 1);
  const inicio = hoje > primeiroDiaMes ? hoje : primeiroDiaMes;
  if (inicio > ultimoDia) return [];

  const ocupados = await sql<{ data: string; tipo: string }[]>`
    SELECT data::text, tipo FROM refeicoes_planeadas WHERE data >= ${inicio} AND data <= ${ultimoDia}`;
  const ocupadosSet = new Set(ocupados.map((o) => o.data + '|' + o.tipo));

  const slots: SlotVazio[] = [];
  const totalDias = diasDoMes(ano, mes);
  for (let dia = 1; dia <= totalDias; dia++) {
    const dataStr = formatarData(ano, mes, dia);
    if (dataStr < inicio) continue;
    for (const tipo of ['Almoço', 'Jantar']) {
      if (!ocupadosSet.has(dataStr + '|' + tipo)) slots.push({ data: dataStr, tipo });
    }
  }
  return slots;
}

interface SugestaoRefeicao {
  data: string; tipo: string; receita_nome: string; acompanhamento?: string; porcoes_base?: number;
  ingredientes?: IngredienteInput[]; notas?: string;
}

// Um mês completo (ex: mês seguinte, ainda todo por preencher) chega às 60+ vagas — pedir tudo
// numa única chamada ao Claude excede o tempo razoável e o JSON sai truncado/inválido. Divide-se
// em lotes de 1 semana e pede-se em paralelo, para que cada chamada seja rápida e caiba no max_tokens.
const LOTE_SLOTS = 14;

function agruparEmLotes<T>(itens: T[], tamanho: number): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < itens.length; i += tamanho) lotes.push(itens.slice(i, i + tamanho));
  return lotes;
}

type ResultadoLote =
  | { sugestoes: SugestaoRefeicao[]; usage: { input_tokens: number; output_tokens: number } }
  | { erro: string };

async function pedirLoteClaude(
  apiKey: string, loteSlots: SlotVazio[], inventario: ItemInventarioRow[], ano: number, mes: number, prefs: Preferencias,
): Promise<ResultadoLote> {
  const user = `Vagas do plano de refeições a preencher (mês ${ano}-${String(mes).padStart(2, '0')}):
\`\`\`json
${JSON.stringify(loteSlots)}
\`\`\`

Inventário actual em casa:
\`\`\`json
${JSON.stringify(inventario)}
\`\`\`

Para CADA vaga da lista, devolve uma sugestão de refeição. Devolve EXCLUSIVAMENTE este JSON, sem texto adicional:
{
  "refeicoes": [
    {
      "data": "YYYY-MM-DD", "tipo": "Almoço"|"Jantar",
      "receita_nome": "<nome do prato>", "acompanhamento": "<acompanhamento, ex: Arroz branco e salada>", "porcoes_base": ${prefs.pessoas},
      "ingredientes": [{"nome": "<ingrediente>", "quantidade": <numero>, "unidade": "<un.>"}],
      "notas": "<passo-chave com o equipamento usado, 1 frase>"
    }
  ]
}`;

  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL_PLANO, max_tokens: 6000,
        system: [{ type: 'text', text: systemPlano(prefs), cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: user }],
      }),
    });
    if (!resp.ok) return { erro: `Claude ${resp.status}` };
    const data = await resp.json();
    let raw: string = (data.content?.[0]?.text ?? '').trim();
    raw = raw.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
    let parsed: { refeicoes?: SugestaoRefeicao[] };
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { erro: `IA devolveu JSON inválido: ${raw.slice(0, 300)}` };
    }
    return { sugestoes: parsed.refeicoes ?? [], usage: data.usage ?? { input_tokens: 0, output_tokens: 0 } };
  } catch (e) {
    return { erro: String(e).slice(0, 150) };
  }
}

export async function refeicoesGerarIA(url: URL): Promise<Response> {
  const mesParam = url.searchParams.get('mes');
  const hoje = new Date();
  const [ano, mes] = mesParam ? mesParam.split('-').map(Number) : [hoje.getFullYear(), hoje.getMonth() + 1];

  const slots = await slotsVazios(ano, mes);
  if (!slots.length) return json({ preenchidos: 0, mensagem: 'Não há vagas por preencher neste mês.' });

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return erro('ANTHROPIC_API_KEY não configurada');

  const inventario = await sql<ItemInventarioRow[]>`SELECT artigo, categoria, quantidade, unidade, local, estado FROM itens_inventario`;
  const prefs = await lerPreferencias();

  const lotes = agruparEmLotes(slots, LOTE_SLOTS);
  const resultados = await Promise.all(lotes.map((lote) => pedirLoteClaude(apiKey, lote, inventario, ano, mes, prefs)));

  let custo = 0;
  const errosLotes: string[] = [];
  const receitasCache = new Map<string, number>();
  let criados = 0;

  for (const r of resultados) {
    if ('erro' in r) { errosLotes.push(r.erro); continue; }
    custo += (r.usage.input_tokens / 1_000_000) * PRECO_HAIKU_INPUT_PER_MTOK +
      (r.usage.output_tokens / 1_000_000) * PRECO_HAIKU_OUTPUT_PER_MTOK;

    for (const s of r.sugestoes) {
      if (!s.data || !s.tipo || !s.receita_nome || !['Almoço', 'Jantar'].includes(s.tipo)) continue;

      const [existenteRefeicao] = await sql<{ id: number }[]>`
        SELECT id FROM refeicoes_planeadas WHERE data = ${s.data} AND tipo = ${s.tipo}`;
      if (existenteRefeicao) continue;

      const chave = s.receita_nome.trim().toLowerCase();
      let receitaId = receitasCache.get(chave);
      if (!receitaId) {
        const [existente] = await sql<{ id: number }[]>`SELECT id FROM receitas WHERE lower(nome) = ${chave}`;
        if (existente) {
          receitaId = existente.id;
        } else {
          const [nova] = await sql<{ id: number }[]>`
            INSERT INTO receitas (nome, acompanhamento, porcoes_base, notas, criado_em)
            VALUES (${s.receita_nome.trim()}, ${s.acompanhamento ?? null}, ${s.porcoes_base ?? prefs.pessoas}, ${s.notas ?? null}, NOW()) RETURNING id`;
          receitaId = nova.id;
          for (const ing of s.ingredientes ?? []) {
            if (!ing.nome) continue;
            await sql`INSERT INTO receita_ingredientes (receita_id, nome, quantidade, unidade)
              VALUES (${receitaId}, ${ing.nome}, ${Number(ing.quantidade ?? 0)}, ${ing.unidade ?? 'un.'})`;
          }
        }
        receitasCache.set(chave, receitaId);
      }

      await sql`INSERT INTO refeicoes_planeadas (data, tipo, receita_id, porcoes)
        VALUES (${s.data}, ${s.tipo}, ${receitaId}, ${prefs.pessoas})`;
      criados++;
    }
  }

  if (criados === 0 && errosLotes.length) return erro(`Erro ao gerar plano: ${errosLotes[0]}`);

  return json({
    preenchidos: criados, custo_usd: Math.round(custo * 1e6) / 1e6, modelo: MODEL_PLANO,
    ...(errosLotes.length ? { avisos: `${errosLotes.length} lote(s) falharam: ${errosLotes[0]}` } : {}),
  });
}

export async function comprasCriar(body: Record<string, unknown>): Promise<Response> {
  const nome = (body.nome as string ?? '').trim();
  if (!nome) return erro('Nome é obrigatório.');
  const categoria = (body.categoria as string | null) ?? null;
  const quantidade = Number(body.quantidade ?? 1);
  const unidade = (body.unidade as string | null) ?? null;
  const [item] = await sql<ItemCompraRow[]>`
    INSERT INTO itens_lista_compras (nome, categoria, quantidade, unidade, origem, comprado, criado_em)
    VALUES (${nome}, ${categoria}, ${quantidade}, ${unidade}, 'manual', FALSE, NOW()) RETURNING *`;
  return json(dictCompra(item));
}

export async function comprasEditar(id: number, body: Record<string, unknown>): Promise<Response> {
  let [item] = await sql<ItemCompraRow[]>`SELECT * FROM itens_lista_compras WHERE id = ${id}`;
  if (!item) return erro('Item não encontrado.', 404);

  if (body.comprado !== undefined) {
    const comprado = Boolean(body.comprado);
    if (comprado !== item.comprado) {
      const sinal = comprado ? 1 : -1;
      const [inv] = await sql<ItemInventarioRow[]>`
        SELECT * FROM itens_inventario WHERE lower(artigo) = ${item.nome.trim().toLowerCase()}
          AND lower(unidade) = ${(item.unidade ?? '').trim().toLowerCase()}`;
      if (inv) {
        const novaQtd = Math.max(0, inv.quantidade + sinal * item.quantidade);
        await sql`UPDATE itens_inventario SET quantidade = ${novaQtd}, atualizado_em = NOW() WHERE id = ${inv.id}`;
      } else if (sinal > 0) {
        await sql`INSERT INTO itens_inventario (local, categoria, artigo, quantidade, unidade, estado, atualizado_em)
          VALUES ('Despensa', ${item.categoria ?? 'Outros'}, ${item.nome}, ${item.quantidade}, ${item.unidade ?? 'un.'}, 'OK', NOW())`;
      }
      await sql`UPDATE itens_lista_compras SET comprado = ${comprado}, comprado_em = ${comprado ? new Date().toISOString() : null} WHERE id = ${id}`;
    }
  }

  const nome = (body.nome as string) ?? item.nome;
  const categoria = body.categoria !== undefined ? (body.categoria as string | null) : item.categoria;
  const unidade = body.unidade !== undefined ? (body.unidade as string | null) : item.unidade;
  const quantidade = body.quantidade !== undefined ? Number(body.quantidade) : item.quantidade;
  [item] = await sql<ItemCompraRow[]>`
    UPDATE itens_lista_compras SET nome=${nome}, categoria=${categoria}, unidade=${unidade}, quantidade=${quantidade}
    WHERE id = ${id} RETURNING *`;
  return json(dictCompra(item));
}

export async function comprasApagar(id: number): Promise<Response> {
  await sql`DELETE FROM itens_lista_compras WHERE id = ${id}`;
  return json({ ok: true });
}

export async function comprasLimparComprados(): Promise<Response> {
  const resultado = await sql`DELETE FROM itens_lista_compras WHERE comprado = TRUE`;
  return json({ ok: true, apagados: resultado.count });
}

export async function comprasRecalcular(url: URL): Promise<Response> {
  const mesParam = url.searchParams.get('mes');
  const hoje = new Date();
  const [ano, mm] = mesParam ? mesParam.split('-').map(Number) : [hoje.getFullYear(), hoje.getMonth() + 1];
  const [inicio, fim] = boundsMes(ano, mm);

  const refeicoes = await sql<{ receita_id: number; porcoes: number }[]>`
    SELECT receita_id, porcoes FROM refeicoes_planeadas
    WHERE data >= ${inicio} AND data < ${fim} AND receita_id IS NOT NULL`;

  const necessario = new Map<string, { nome: string; unidade: string; quantidade: number }>();
  for (const refeicao of refeicoes) {
    const [receita] = await sql<{ porcoes_base: number }[]>`SELECT porcoes_base FROM receitas WHERE id = ${refeicao.receita_id}`;
    if (!receita || !receita.porcoes_base) continue;
    const fator = (refeicao.porcoes || receita.porcoes_base) / receita.porcoes_base;
    const ingredientes = await sql<IngredienteRow[]>`SELECT * FROM receita_ingredientes WHERE receita_id = ${refeicao.receita_id}`;
    for (const ing of ingredientes) {
      const k = chave(ing.nome, ing.unidade);
      const entrada = necessario.get(k) ?? { nome: ing.nome, unidade: ing.unidade, quantidade: 0 };
      entrada.quantidade += ing.quantidade * fator;
      necessario.set(k, entrada);
    }
  }

  const inventario = await sql<ItemInventarioRow[]>`SELECT artigo, unidade, quantidade FROM itens_inventario`;
  const emStock = new Map<string, number>();
  for (const item of inventario) {
    const k = chave(item.artigo, item.unidade);
    emStock.set(k, (emStock.get(k) ?? 0) + item.quantidade);
  }

  const aComprar = new Map<string, { nome: string; unidade: string; quantidade: number }>();
  for (const [k, dados] of necessario) {
    const falta = dados.quantidade - (emStock.get(k) ?? 0);
    if (falta > 0.001) aComprar.set(k, { nome: dados.nome, unidade: dados.unidade, quantidade: Math.round(falta * 1000) / 1000 });
  }

  const existentes = await sql<ItemCompraRow[]>`SELECT * FROM itens_lista_compras WHERE origem = 'auto' AND comprado = FALSE`;
  const porChaveExistente = new Map(existentes.map((i) => [chave(i.nome, i.unidade), i]));

  for (const [k, item] of porChaveExistente) {
    if (!aComprar.has(k)) await sql`DELETE FROM itens_lista_compras WHERE id = ${item.id}`;
  }
  for (const [k, dados] of aComprar) {
    const existente = porChaveExistente.get(k);
    if (existente) {
      await sql`UPDATE itens_lista_compras SET quantidade = ${dados.quantidade} WHERE id = ${existente.id}`;
    } else {
      await sql`INSERT INTO itens_lista_compras (nome, unidade, quantidade, origem, comprado, criado_em)
        VALUES (${dados.nome}, ${dados.unidade}, ${dados.quantidade}, 'auto', FALSE, NOW())`;
    }
  }

  const itens = await sql<ItemCompraRow[]>`
    SELECT * FROM itens_lista_compras ORDER BY comprado ASC, categoria ASC NULLS LAST, nome ASC`;
  const precos = await precosActuais();
  return json(itens.map((i) => dictCompra(i, precos)));
}
