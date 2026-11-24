// Categorização IA — porto de categorizador_ia.py (camadas: cache local + Claude).
// Nota: a camada keyword curada (parsers._auto_categorizar) fica para depois;
// descritivos não-cacheados vão directos à Claude (resultado correcto, +custo).
import { sql } from './db.ts';
import { emit } from './event_store.ts';
import { normalizarDescritivo } from './texto.ts';

const MODEL = 'claude-haiku-4-5-20251001';
const BATCH_SIZE = 25;

export interface CatRow { id: number; nome: string; tipo: string }

export async function aprenderRegra(descritivo: string, categoriaId: number, origem = 'manual', confianca = 100): Promise<{ padrao_norm: string; categoria_id: number; origem: string } | null> {
  const norm = normalizarDescritivo(descritivo);
  if (!norm || !categoriaId) return null;
  await sql`
    INSERT INTO regras_categoria (padrao_norm, categoria_id, origem, confianca, vezes_aplicada, criada_em, atualizada_em)
    VALUES (${norm}, ${categoriaId}, ${origem}, ${confianca}, 0, NOW(), NOW())
    ON CONFLICT (padrao_norm) DO UPDATE SET
      categoria_id = ${categoriaId}, origem = ${origem},
      confianca = GREATEST(regras_categoria.confianca, ${confianca}), atualizada_em = NOW()
  `;
  return { padrao_norm: norm, categoria_id: categoriaId, origem };
}

async function categorizarViaRegras(descritivo: string): Promise<number | null> {
  const norm = normalizarDescritivo(descritivo);
  if (!norm) return null;
  const [r] = await sql<{ categoria_id: number }[]>`SELECT categoria_id FROM regras_categoria WHERE padrao_norm = ${norm} LIMIT 1`;
  if (r) {
    await sql`UPDATE regras_categoria SET vezes_aplicada = vezes_aplicada + 1, atualizada_em = NOW() WHERE padrao_norm = ${norm}`;
    return r.categoria_id;
  }
  return null;
}

function buildSystem(cats: CatRow[]): string {
  const linhas = [...cats].sort((a, b) => (a.tipo + a.nome).localeCompare(b.tipo + b.nome))
    .map((c) => `  ${c.id}. ${c.nome} (${c.tipo})`).join('\n');
  return `És um classificador de transações bancárias portuguesas. Recebes descritivos de extractos e atribuis cada um a UMA das categorias abaixo.

Categorias disponíveis (id. nome (tipo)):
${linhas}

REGRAS:
- Pagamentos a cartões de crédito do próprio utilizador (Pag.Cta.Cart, deb. mensal) -> "Créditos"
- Transferências (TRF, TRF.IMED., TRF CRED, etc.) SÓ são "Transferências Internas" quando o nome do remetente/destinatário é uma conta própria do utilizador: "Alexandre Manuel São Miguel Mendes" (ou variações/abreviaturas do mesmo nome), "Refirvo" ou "Refoco". Para QUALQUER outro nome de pessoa ou entidade -> "Transferências" se for entrada ou "Transferências para Terceiros" se for saída — NUNCA "Transferências Internas" nesses casos
- Cashback ou devoluções -> "Reembolsos"
- Salário, ordenado, vencimento -> "Salário"
- Créditos da Segurança Social (TRF CRED SEPA+ SEGURANÇA SOCIAL, entrada) -> "Salário" (subsídio que substitui o salário)
- Depósitos na XTB (descritivo começa por "50422508-") -> "Transferências Internas"
- Capital de um empréstimo recebido ("UTILIZACAO DE CAPITAL") -> "Empréstimos"; imposto do selo sobre essa utilização ("SELO S/ UTILIZACAO CAPITAL") e custos de abertura ou transferência de crédito habitação -> "Operações de Capital"
- "AUCHAN ENERGY" é sempre combustível -> "Gasóleo"; qualquer outro AUCHAN (hipermercado) -> "Alimentação"
- Compras em lojas físicas no estrangeiro ("COMPRA ESTRANG" com sufixo de país como ITA, GRC, ESP, FRA, GBR) -> "Viagens"; serviços online cobrados do estrangeiro (Apple, Google, Twilio, Facebook...) seguem a sua regra própria
- Levantamentos em caixa automática ("LEV ...") -> "Levantamentos"
- Parques de estacionamento ("PARQUE", "PARKING", "CPA", "EMPARK", "SABA") -> "Estacionamento"
- Auto-estradas ("A1", "A4", "A11"... seguido do nome da praça) e Via Verde -> "Portagens"
- Pagamento antecipado do cartão Bankinter ("CARTOES BK PAG ANTECIPADO") -> "Créditos"
- Juros credores da conta ("JUROS CREDORES") -> "Dividendos"
- Transferências para pessoas: se houver correcções do utilizador para a mesma pessoa, segue a categoria dessas correcções (o utilizador classifica pelo motivo)
- Nespresso (máquina do trabalho) -> "Café no trabalho"; Uber Eats, Glovo, Bolt Food -> "Take-away"
- Zippy, Toys R Us e lojas de criança -> "Roupa e brinquedos (filhos)"
- Facebook Ads ("FACEBK") e Canva -> "Maternidade Descomplicada"; Twilio -> "Somnium Properties"
- Se incerto com confiança <40, usa "Outros"
- Devolve EXCLUSIVAMENTE JSON válido, sem texto adicional`;
}

export interface Correccao { padrao_norm: string; nome: string; categoria_id: number; tipo: string; palavras: Set<string> }

const palavrasDe = (norm: string) => new Set(norm.toLowerCase().split(/[^a-zà-ÿ0-9]+/).filter((w) => w.length >= 3 && !/\d/.test(w)));

export async function carregarCorreccoes(): Promise<Correccao[]> {
  const rows = await sql<{ padrao_norm: string; nome: string; categoria_id: number; tipo: string }[]>`
    SELECT r.padrao_norm, c.nome, c.id AS categoria_id, c.tipo FROM regras_categoria r JOIN categorias c ON c.id = r.categoria_id
    WHERE r.origem = 'manual'`;
  const todas = rows.map((r) => ({ ...r, palavras: palavrasDe(r.padrao_norm) }));
  // palavras de prefixo bancario (compra, tpa, trf, imed...) aparecem em muitas correccoes e nao distinguem nada
  const freq = new Map<string, number>();
  for (const r of todas) for (const w of r.palavras) freq.set(w, (freq.get(w) ?? 0) + 1);
  const limite = Math.max(5, todas.length * 0.03);
  for (const r of todas) r.palavras = new Set([...r.palavras].filter((w) => (freq.get(w) ?? 0) <= limite));
  return todas.filter((r) => r.palavras.size);
}

// Correccoes do utilizador parecidas com os descritivos do lote (3 por descritivo, 30 no total),
// dadas ao modelo como exemplos: aprende com os casos que ja se confirmaram certos.
export function exemplosParecidos(descritivos: string[], correccoes: Correccao[]): Correccao[] {
  const escolhidas = new Map<string, Correccao>();
  for (const d of descritivos) {
    const p = palavrasDe(normalizarDescritivo(d) ?? '');
    if (!p.size) continue;
    correccoes
      .map((c) => ({ c, n: [...c.palavras].filter((w) => p.has(w)).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, 3)
      .forEach((x) => { if (escolhidas.size < 30) escolhidas.set(x.c.padrao_norm, x.c); });
  }
  return [...escolhidas.values()];
}

export async function categorizarBatchClaude(descritivos: string[], cats: CatRow[], sentidos: string[] = [], correccoes: Correccao[] = []): Promise<Record<string, { categoria_id: number; confianca: number }>> {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey || !descritivos.length) return {};
  // o sentido (entrada/saida) diz que tipo de categoria e valido para cada descritivo
  const arr = descritivos.map((d, i) => `  ${i + 1}. "${d}"${sentidos[i] ? ` (${sentidos[i]})` : ''}`).join('\n');
  const ex = exemplosParecidos(descritivos, correccoes);
  const bloco = ex.length
    ? `Correcções feitas pelo utilizador (descritivo -> categoria). Segue estes casos para descritivos semelhantes:\n${ex.map((c) => `  "${c.padrao_norm}" -> ${c.nome}`).join('\n')}\n\n`
    : '';
  const user = `${bloco}Classifica os seguintes ${descritivos.length} descritivos:\n\n${arr}\n\nDevolve JSON: {"resultados":[{"i":1,"categoria_id":<int>,"confianca":<int 0-100>}]}`;
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: Deno.env.get('ANTHROPIC_MODEL') || MODEL, max_tokens: 2000,
        system: [{ type: 'text', text: buildSystem(cats), cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: user }],
      }),
    });
    if (!resp.ok) return {};
    const data = await resp.json();
    let raw = (data.content?.[0]?.text ?? '').trim();
    raw = raw.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
    const parsed = JSON.parse(raw);
    const validos = new Set(cats.map((c) => c.id));
    const out: Record<string, { categoria_id: number; confianca: number }> = {};
    for (const e of parsed.resultados ?? []) {
      const idx = (e.i ?? 0) - 1;
      if (idx >= 0 && idx < descritivos.length && validos.has(e.categoria_id)) {
        out[descritivos[idx]] = { categoria_id: e.categoria_id, confianca: e.confianca ?? 50 };
      }
    }
    return out;
  } catch (_) {
    return {};
  }
}

// deno-lint-ignore no-explicit-any
// `soIds`: restringe aos movimentos indicados (ex.: os acabados de importar), para nao
// reclassificar os que o utilizador deixou de proposito sem categoria.
export async function categorizarTransacoesPendentes(limite = 1000, soIds: number[] | null = null): Promise<any> {
  const cats = await sql<CatRow[]>`SELECT id, nome, tipo FROM categorias`;
  const catOutros = cats.find((c) => c.nome === 'Outros' && c.tipo === 'saida')?.id ?? null;
  // catOutros pode ser null: nesse caso `categoria_id = NULL` nunca dá match, equivale a só IS NULL.
  const pendentes = soIds === null
    ? await sql<{ id: number; descricao: string; valor: number }[]>`
      SELECT id, descricao, valor::int AS valor FROM transacoes
      WHERE categoria_id IS NULL OR categoria_id = ${catOutros}
      LIMIT ${limite}`
    : await sql<{ id: number; descricao: string; valor: number }[]>`
      SELECT id, descricao, valor::int AS valor FROM transacoes
      WHERE (categoria_id IS NULL OR categoria_id = ${catOutros}) AND id = ANY(${soIds}::int[])
      LIMIT ${limite}`;
  // Uma categoria so serve se o tipo bater com o sentido do movimento (ha nomes repetidos,
  // ex.: "Outros" de entrada e de saida). Categorias de sistema servem nos dois sentidos.
  const SISTEMA = new Set(['Transferências Internas', 'Créditos', 'Reembolsos', 'Ajuste de Reconciliação', 'Empréstimos', 'Operações de Capital']);
  const porId = new Map(cats.map((c) => [c.id, c]));
  const sentido = (v: number) => (v < 0 ? 'saida' : 'entrada');
  const ajustar = (catId: number | null, v: number): number | null => {
    const c = catId === null ? undefined : porId.get(catId);
    if (!c) return null;
    if (SISTEMA.has(c.nome) || c.tipo === sentido(v)) return c.id;
    return cats.find((x) => x.nome === c.nome && x.tipo === sentido(v))?.id ?? null;
  };
  // deno-lint-ignore no-explicit-any
  const rel: any = { total_pendentes: pendentes.length, por_regra_local: 0, por_keyword: 0, por_claude: 0, sem_classificacao: 0, descritivos_unicos: 0, batches_claude: 0, custo_usd_total: 0 };
  if (!pendentes.length) return rel;

  // Camada 1: cache de regras
  const paraClaude: { id: number; descricao: string; valor: number }[] = [];
  for (const t of pendentes) {
    const catId = ajustar(await categorizarViaRegras(t.descricao), t.valor);
    if (catId) { await sql`UPDATE transacoes SET categoria_id = ${catId} WHERE id = ${t.id}`; rel.por_regra_local += 1; }
    else paraClaude.push(t);
  }

  // Camada 3: Claude por descritivo único
  const unicos = new Map<string, { original: string; ids: number[]; valor: number }>();
  for (const t of paraClaude) {
    const norm = normalizarDescritivo(t.descricao);
    if (!norm) continue;
    const chave = `${norm}|${sentido(t.valor)}`;
    const u = unicos.get(chave) ?? { original: t.descricao, ids: [] as number[], valor: t.valor };
    u.ids.push(t.id); unicos.set(chave, u);
  }
  rel.descritivos_unicos = unicos.size;

  const lista = [...unicos.values()];
  const correccoes = lista.length ? await carregarCorreccoes() : [];
  for (let i = 0; i < lista.length; i += BATCH_SIZE) {
    const batch = lista.slice(i, i + BATCH_SIZE);
    const resultados = await categorizarBatchClaude(batch.map((b) => b.original), cats, batch.map((b) => sentido(b.valor)), correccoes);
    rel.batches_claude += 1;
    for (const u of batch) {
      const info = resultados[u.original];
      const catId = info ? ajustar(info.categoria_id, u.valor) : null;
      if (!catId) continue;
      await aprenderRegra(u.original, catId, 'claude', info.confianca);
      await sql`UPDATE transacoes SET categoria_id = ${catId} WHERE id = ANY(${u.ids})`;
      rel.por_claude += u.ids.length;
    }
  }
  rel.sem_classificacao = paraClaude.length - rel.por_claude;

  const aplicadas = rel.por_regra_local + rel.por_claude;
  if (aplicadas > 0) {
    await emit('categorizacao_aplicada', { total: aplicadas, por_regra_local: rel.por_regra_local, por_claude: rel.por_claude, descritivos_novos: unicos.size }, 'sistema');
  }
  return rel;
}

// Categorizacoes feitas pela IA que contrariam a maioria das correccoes parecidas do utilizador:
// sao os erros mais provaveis, por isso vao primeiro a revisao. Manter ou trocar grava a decisao
// como correccao, que passa a servir de exemplo nas categorizacoes seguintes.
export async function categoriasARever(limite = 20) {
  const correccoes = await carregarCorreccoes();
  const regrasIA = await sql<{ padrao_norm: string; categoria_id: number; nome: string }[]>`
    SELECT r.padrao_norm, r.categoria_id, c.nome FROM regras_categoria r JOIN categorias c ON c.id = r.categoria_id
    WHERE r.origem = 'claude'`;
  const suspeitas = new Map<string, { actual: string; categoria_id: number; sugerida: string; apoio: number; de: number; exemplos: string[]; cands: Correccao[] }>();
  for (const r of regrasIA) {
    const p = palavrasDe(r.padrao_norm);
    if (!p.size) continue;
    const viz = correccoes
      .map((c) => ({ c, n: [...c.palavras].filter((w) => p.has(w)).length }))
      // para acusar um erro exige-se mais do que para dar um exemplo: 2 palavras raras em comum
      // (uma so junta comerciantes da mesma terra, ex.: "canidelo")
      .filter((x) => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 5).map((x) => x.c);
    if (viz.length < 2) continue;
    const votos = new Map<string, number>();
    for (const v of viz) votos.set(v.nome, (votos.get(v.nome) ?? 0) + 1);
    const [nome, n] = [...votos.entries()].sort((a, b) => b[1] - a[1])[0];
    if (nome === r.nome || n < 2 || n / viz.length < 0.6) continue;
    suspeitas.set(r.padrao_norm, { actual: r.nome, categoria_id: r.categoria_id, sugerida: nome, apoio: n, de: viz.length, exemplos: viz.filter((v) => v.nome === nome).slice(0, 3).map((v) => v.padrao_norm), cands: viz.filter((v) => v.nome === nome) });
  }
  if (!suspeitas.size) return { itens: [] };
  const tx = await sql<{ id: number; data: string; descricao: string; valor: number; categoria_id: number }[]>`
    SELECT id, data::text AS data, descricao, valor::int AS valor, categoria_id FROM transacoes WHERE categoria_id IS NOT NULL ORDER BY data DESC`;
  const sistema = new Set((await sql<{ id: number }[]>`SELECT id FROM categorias WHERE sistema`).map((c) => c.id));
  const cats = await sql<CatRow[]>`SELECT id, nome, tipo FROM categorias`;
  const grupos = new Map<string, { padrao: string; sentido: string; ids: number[]; ultima: string; descricao: string; valor_total: number }>();
  for (const t of tx) {
    const norm = normalizarDescritivo(t.descricao);
    const s = norm ? suspeitas.get(norm) : undefined;
    if (!s || t.categoria_id !== s.categoria_id) continue;
    const sentido = t.valor < 0 ? 'saida' : 'entrada';
    const k = `${norm}|${sentido}`;
    const g = grupos.get(k) ?? { padrao: norm!, sentido, ids: [], ultima: t.data, descricao: t.descricao, valor_total: 0 };
    g.ids.push(t.id); g.valor_total += t.valor; grupos.set(k, g);
  }
  const itens = [];
  for (const g of grupos.values()) {
    const s = suspeitas.get(g.padrao)!;
    if (g.sentido === 'entrada' && s.sugerida === 'Transferências para Terceiros') continue;
    if (g.sentido === 'saida' && s.sugerida === 'Transferências') continue;
    const alvo = s.cands.find((c) => sistema.has(c.categoria_id) || c.tipo === g.sentido)?.categoria_id
      ?? cats.find((c) => c.nome === s.sugerida && c.tipo === g.sentido)?.id;
    if (!alvo) continue;
    itens.push({ descricao: g.descricao, transacao_ids: g.ids, movimentos: g.ids.length, ultima: g.ultima, valor_total: g.valor_total / 100,
      categoria_actual: s.actual, categoria_actual_id: s.categoria_id, categoria_sugerida: s.sugerida, categoria_sugerida_id: alvo,
      apoio: `${s.apoio} de ${s.de} correcções parecidas`, exemplos: s.exemplos });
  }
  itens.sort((a, b) => b.movimentos - a.movimentos || b.ultima.localeCompare(a.ultima));
  return { total: itens.length, itens: itens.slice(0, limite) };
}
