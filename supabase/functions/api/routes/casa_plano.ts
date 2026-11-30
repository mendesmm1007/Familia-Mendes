// Casa: preferências do plano, preços dos supermercados, custo estimado do plano e ficha da receita.
import { sql } from '../../_shared/db.ts';
import { json, erro, boundsMes } from '../../_shared/http.ts';
import { procurarNoSite, SUPERMERCADOS_COM_SITE, type ProdutoSite } from './precos_supermercado.ts';
import { dadosConsumoMes } from './orcamentos.ts';

const MODEL = 'claude-haiku-4-5-20251001';
const VALIDADE_PRECO_DIAS = 7;
const LOTE_PRECOS = 10;

// ── Preferências ─────────────────────────────────────

export interface Preferencias {
  pessoas: number;
  orcamento_semanal: number;   // EUR
  supermercado: string | null;   // o primeiro escolhido (compatibilidade)
  supermercados: string[];
  estilos: string[];
  restricoes: string[];
  alergias: string[];
  proteinas: string[];
  bloqueados: string[];
  equipamentos: string[];
  definidas: boolean;
}

interface PrefRow {
  pessoas: number; orcamento_semanal_centimos: number; supermercado: string | null;
  estilos: string | null; restricoes: string | null; alergias: string | null; proteinas: string | null;
  bloqueados: string | null; equipamentos: string | null;
}

function lista(v: string | null): string[] {
  if (!v) return [];
  try { const x = JSON.parse(v); return Array.isArray(x) ? x.map(String) : []; } catch { return []; }
}

export async function lerPreferencias(): Promise<Preferencias> {
  // Sem a migração fase14 a tabela não existe: devolve os valores por defeito em vez de partir a Casa.
  const [p] = await sql<PrefRow[]>`SELECT * FROM casa_preferencias WHERE id = 1`.catch(() => [] as PrefRow[]);
  if (!p) {
    return { pessoas: 2, orcamento_semanal: 0, supermercado: null, supermercados: [], estilos: [], restricoes: [], alergias: [],
      proteinas: [], bloqueados: [], equipamentos: ['Bimby TM6'], definidas: false };
  }
  // Vários supermercados guardados na mesma coluna, separados por vírgula (nenhum id tem vírgulas).
  const sms = (p.supermercado ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return {
    pessoas: p.pessoas, orcamento_semanal: p.orcamento_semanal_centimos / 100,
    supermercado: sms[0] ?? null, supermercados: sms,
    estilos: lista(p.estilos), restricoes: lista(p.restricoes), alergias: lista(p.alergias),
    proteinas: lista(p.proteinas), bloqueados: lista(p.bloqueados), equipamentos: lista(p.equipamentos),
    definidas: true,
  };
}

export async function preferenciasLer(): Promise<Response> {
  return json(await lerPreferencias());
}

export async function preferenciasGravar(body: Record<string, unknown>): Promise<Response> {
  const pessoas = Math.max(1, Math.min(12, Math.round(Number(body.pessoas ?? 2))));
  const orc = Math.max(0, Math.round(Number(body.orcamento_semanal ?? 0) * 100));
  const escolhidos = Array.isArray(body.supermercados) ? body.supermercados as unknown[]
    : (body.supermercado ? [body.supermercado] : []);
  const sms = [...new Set(escolhidos.map((x) => String(x).trim().toLowerCase().replace(/,/g, ' ')).filter(Boolean))].slice(0, 8);
  const supermercado = sms.length ? sms.join(',') : null;
  const arr = (k: string) => JSON.stringify(Array.isArray(body[k]) ? (body[k] as unknown[]).map(String).slice(0, 60) : []);
  await sql`
    INSERT INTO casa_preferencias (id, pessoas, orcamento_semanal_centimos, supermercado, estilos, restricoes, alergias,
      proteinas, bloqueados, equipamentos, atualizado_em)
    VALUES (1, ${pessoas}, ${orc}, ${supermercado}, ${arr('estilos')}, ${arr('restricoes')}, ${arr('alergias')},
      ${arr('proteinas')}, ${arr('bloqueados')}, ${arr('equipamentos')}, NOW())
    ON CONFLICT (id) DO UPDATE SET pessoas = EXCLUDED.pessoas,
      orcamento_semanal_centimos = EXCLUDED.orcamento_semanal_centimos, supermercado = EXCLUDED.supermercado,
      estilos = EXCLUDED.estilos, restricoes = EXCLUDED.restricoes, alergias = EXCLUDED.alergias,
      proteinas = EXCLUDED.proteinas, bloqueados = EXCLUDED.bloqueados, equipamentos = EXCLUDED.equipamentos,
      atualizado_em = NOW()`;
  return json(await lerPreferencias());
}

// ── Preços ───────────────────────────────────────────

interface PrecoRow {
  termo: string; produto: string | null; url: string | null; preco_centimos: number | null;
  preco_base_centimos: number; unidade_base: string; fator: number; fonte: string; atualizado_em: Date | string;
}

export function normalizar(nome: string): string {
  return nome.trim().toLowerCase().replace(/\s+/g, ' ');
}
export function chavePreco(nome: string, unidade: string | null): string {
  return normalizar(nome) + '|' + normalizar(unidade ?? 'un.');
}

// Conversão determinística quando a unidade da receita é de massa/volume (a IA só decide o resto).
export function fatorDirecto(unidade: string, base: string): number | null {
  const u = normalizar(unidade).replace(/\.$/, '');
  const massa: Record<string, number> = { g: 0.001, gr: 0.001, grama: 0.001, gramas: 0.001, kg: 1 };
  const volume: Record<string, number> = { ml: 0.001, cl: 0.01, dl: 0.1, l: 1, lt: 1, litro: 1, litros: 1 };
  if (base === 'kg' && u in massa) return massa[u];
  if (base === 'l' && u in volume) return volume[u];
  if (base === 'un' && ['un', 'unid', 'unidade', 'unidades'].includes(u)) return 1;
  return null;
}

export async function precosEmCache(supermercado: string): Promise<Map<string, PrecoRow>> {
  const rows = await sql<PrecoRow[]>`
    SELECT termo, produto, url, preco_centimos, preco_base_centimos, unidade_base, fator, fonte, atualizado_em
    FROM casa_precos WHERE supermercado = ${supermercado}`.catch(() => [] as PrecoRow[]);
  return new Map(rows.map((r) => [r.termo, r]));
}

export type PrecoMelhor = PrecoRow & { supermercado: string };

// Para cada ingrediente, o preço mais baixo entre os supermercados escolhidos (por unidade da receita).
export async function precosMaisBaratos(sms: string[]): Promise<{ melhor: Map<string, PrecoMelhor>; porSm: Map<string, Map<string, PrecoRow>> }> {
  const porSm = new Map<string, Map<string, PrecoRow>>();
  for (const sm of sms) porSm.set(sm, await precosEmCache(sm));
  const melhor = new Map<string, PrecoMelhor>();
  for (const [sm, cache] of porSm) {
    for (const [termo, p] of cache) {
      if (!p.preco_base_centimos || !Number(p.fator)) continue;
      const actual = melhor.get(termo);
      if (!actual || Number(p.fator) * p.preco_base_centimos < Number(actual.fator) * actual.preco_base_centimos) {
        melhor.set(termo, { ...p, supermercado: sm });
      }
    }
  }
  return { melhor, porSm };
}

export function custoCentimos(p: PrecoRow | undefined, quantidade: number): number | null {
  if (!p || !p.preco_base_centimos) return null;
  return Math.round(quantidade * Number(p.fator) * p.preco_base_centimos);
}

interface Necessario { termo: string; nome: string; unidade: string }

async function ingredientesNecessarios(ano: number, mes: number): Promise<Necessario[]> {
  const [inicio, fim] = boundsMes(ano, mes);
  const rows = await sql<{ nome: string; unidade: string }[]>`
    SELECT DISTINCT ri.nome, ri.unidade FROM refeicoes_planeadas rp
    JOIN receita_ingredientes ri ON ri.receita_id = rp.receita_id
    WHERE rp.data >= ${inicio} AND rp.data < ${fim}
    UNION
    SELECT DISTINCT nome, COALESCE(unidade, 'un.') FROM itens_lista_compras WHERE comprado = FALSE`;
  const vistos = new Map<string, Necessario>();
  for (const r of rows) {
    const termo = chavePreco(r.nome, r.unidade);
    if (!vistos.has(termo)) vistos.set(termo, { termo, nome: r.nome, unidade: r.unidade || 'un.' });
  }
  return [...vistos.values()];
}

interface EscolhaIA { i: number; k: number | null; unidade_base: string; fator: number; preco_base_eur: number | null }

export async function escolherComIA(
  apiKey: string, supermercado: string, itens: (Necessario & { candidatos: ProdutoSite[] })[],
): Promise<EscolhaIA[]> {
  const entrada = itens.map((it, i) => ({
    i, ingrediente: it.nome, unidade_receita: it.unidade,
    candidatos: it.candidatos.map((c, k) => ({
      k, nome: c.nome, preco_eur: c.preco_centimos / 100,
      preco_base_eur: c.preco_base_centimos != null ? c.preco_base_centimos / 100 : null, unidade_base: c.unidade_base,
    })),
  }));
  const system = `Associas ingredientes de receitas a produtos de supermercado em Portugal e estimas custos.
Para cada ingrediente:
- "k": índice do candidato que É EXACTAMENTE o ingrediente (genérico e comum, o mais barato que sirva; evita bio, gourmet,
  fatiado, já cozinhado ou congelado se o ingrediente não o pede). Cuidado com nomes parecidos: "alho" é alho (cabeça),
  NÃO alho-francês; "natas" não é "natas vegetais"; "fiambre de peito de frango" não é "peito de frango".
  null se nenhum candidato é o ingrediente ou não há candidatos.
- "unidade_base": SÓ "kg", "l" ou "un". Se o candidato escolhido tem unidade_base, usa essa.
- "fator": quantas unidade_base corresponde 1 unidade_receita, na unidade_base que devolveste (ex: 1 dente de alho = 0.005 kg;
  1 colher de sopa de azeite = 0.015 l; 1 lata de grão = 0.4 kg; 1 cebola = 0.15 kg; 1 ovo com unidade_base "un" = 1).
- "preco_base_eur": preço por unidade_base. Se o candidato escolhido tem preco_base_eur nessa unidade, repete-o; senão deduz
  da embalagem (preço / quantidade da embalagem) ou estima o preço típico no ${supermercado} em 2026.
Devolve EXCLUSIVAMENTE JSON: {"itens":[{"i":0,"k":0,"unidade_base":"kg","fator":0.001,"preco_base_eur":2.29}]}`;
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, max_tokens: 3000,
      system: [{ type: 'text', text: system }],
      messages: [{ role: 'user', content: JSON.stringify(entrada) }],
    }),
  });
  if (!resp.ok) throw new Error(`Claude ${resp.status}`);
  const data = await resp.json();
  const raw = String(data.content?.[0]?.text ?? '').trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
  const parsed = JSON.parse(raw) as { itens?: EscolhaIA[] };
  return parsed.itens ?? [];
}

// Resolve em lotes: cada chamada trata até LOTE_PRECOS ingredientes sem preço válido e diz quantos faltam;
// o frontend repete até pendentes = 0 (assim nenhuma chamada se aproxima do limite de tempo).
export async function precosResolver(url: URL): Promise<Response> {
  const prefs = await lerPreferencias();
  if (!prefs.supermercados.length) return erro('Escolhe primeiro o supermercado nas preferências.');
  const mesParam = url.searchParams.get('mes');
  const hoje = new Date();
  const [ano, mes] = mesParam ? mesParam.split('-').map(Number) : [hoje.getFullYear(), hoje.getMonth() + 1];
  // Forçar = envelhecer os preços em cache; os pedidos seguintes refazem-nos supermercado a supermercado.
  if (url.searchParams.get('forcar') === '1') {
    await sql`UPDATE casa_precos SET atualizado_em = '2000-01-01' WHERE supermercado = ANY(${prefs.supermercados})`;
  }

  const necessarios = await ingredientesNecessarios(ano, mes);
  const limite = Date.now() - VALIDADE_PRECO_DIAS * 86400000;
  let sm = '';
  let emFalta: Necessario[] = [];
  let pendentesOutros = 0;
  for (const s of prefs.supermercados) {
    const cache = await precosEmCache(s);
    const falta = necessarios.filter((n) => {
      const c = cache.get(n.termo);
      return !c || new Date(c.atualizado_em).getTime() < limite;
    });
    if (!sm && falta.length) { sm = s; emFalta = falta; } else pendentesOutros += falta.length;
  }
  if (!emFalta.length) return json({ resolvidos: 0, pendentes: 0, total: necessarios.length * prefs.supermercados.length, avisos: [] });

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return erro('ANTHROPIC_API_KEY não configurada');

  const lote = emFalta.slice(0, LOTE_PRECOS);
  const comSite = (SUPERMERCADOS_COM_SITE as readonly string[]).includes(sm);
  const avisos: string[] = [];
  const itens = await Promise.all(lote.map(async (n) => {
    let candidatos: ProdutoSite[] = [];
    if (comSite) {
      try { candidatos = await procurarNoSite(sm, n.nome); } catch (e) { avisos.push(String(e).slice(0, 80)); }
    }
    return { ...n, candidatos };
  }));

  let escolhas: EscolhaIA[];
  try {
    escolhas = await escolherComIA(apiKey, sm, itens);
  } catch (e) {
    return erro('Não foi possível estimar os preços: ' + String(e).slice(0, 120), 502);
  }

  let resolvidos = 0;
  for (const e of escolhas) {
    const it = itens[e.i];
    if (!it) continue;
    const cand = e.k != null ? it.candidatos[e.k] : undefined;
    // O fator da IA está na unidade que ela devolveu: o preço do site só serve se for na mesma unidade.
    let unidadeBase = String(e.unidade_base ?? cand?.unidade_base ?? 'un').toLowerCase();
    let precoIA = e.preco_base_eur != null ? Number(e.preco_base_eur) * 100 : null;
    let fatorIA = Math.max(0, Number(e.fator) || 0);
    if (unidadeBase === 'g' || unidadeBase === 'ml') {
      unidadeBase = unidadeBase === 'g' ? 'kg' : 'l';
      if (precoIA != null) precoIA *= 1000;
      fatorIA /= 1000;
    }
    if (!['kg', 'l', 'un'].includes(unidadeBase)) continue;
    let precoBase = cand?.preco_base_centimos != null && cand.unidade_base === unidadeBase
      ? cand.preco_base_centimos
      : (precoIA != null ? Math.round(precoIA) : null);
    if (!precoBase || precoBase <= 0) continue;
    if (precoBase > 20000) precoBase = 20000;
    const fator = fatorDirecto(it.unidade, unidadeBase) ?? fatorIA;
    if (!fator) continue;
    const fonte = cand ? 'site' : 'ia';
    await sql`
      INSERT INTO casa_precos (supermercado, termo, produto, produto_id, url, preco_centimos, preco_base_centimos,
        unidade_base, fator, fonte, atualizado_em)
      VALUES (${sm}, ${it.termo}, ${cand?.nome ?? null}, ${cand?.id ?? null}, ${cand?.url ?? null},
        ${cand?.preco_centimos ?? null}, ${precoBase}, ${unidadeBase}, ${fator}, ${fonte}, NOW())
      ON CONFLICT (supermercado, termo) DO UPDATE SET produto = EXCLUDED.produto, produto_id = EXCLUDED.produto_id,
        url = EXCLUDED.url, preco_centimos = EXCLUDED.preco_centimos, preco_base_centimos = EXCLUDED.preco_base_centimos,
        unidade_base = EXCLUDED.unidade_base, fator = EXCLUDED.fator, fonte = EXCLUDED.fonte, atualizado_em = NOW()`;
    resolvidos++;
  }
  // Ingredientes que a IA não conseguiu resolver não podem bloquear o ciclo: marca-os com preço 0
  // só se ficaram de fora deste lote, para o próximo pedido avançar.
  const tratados = new Set(escolhas.map((e) => itens[e.i]?.termo));
  for (const it of itens) {
    if (!tratados.has(it.termo)) {
      await sql`
        INSERT INTO casa_precos (supermercado, termo, preco_base_centimos, unidade_base, fator, fonte, atualizado_em)
        VALUES (${sm}, ${it.termo}, 0, 'un', 0, 'sem', NOW())
        ON CONFLICT (supermercado, termo) DO UPDATE SET fonte = 'sem', preco_base_centimos = 0, atualizado_em = NOW()`;
    }
  }
  return json({
    resolvidos, pendentes: Math.max(0, emFalta.length - lote.length) + pendentesOutros,
    total: necessarios.length * prefs.supermercados.length, supermercado: sm,
    avisos: [...new Set(avisos)].slice(0, 3),
  });
}

// ── Custo estimado do plano (por semana) + orçamento real de Supermercado ──

function iso(d: Date): string { return d.toISOString().slice(0, 10); }

export async function custosMes(url: URL): Promise<Response> {
  const mesParam = url.searchParams.get('mes');
  const hoje = new Date();
  const [ano, mes] = mesParam ? mesParam.split('-').map(Number) : [hoje.getFullYear(), hoje.getMonth() + 1];
  const [inicio, fim] = boundsMes(ano, mes);
  const prefs = await lerPreferencias();
  const sms = prefs.supermercados;

  const rows = await sql<{ data: string; receita_id: number; porcoes: number; porcoes_base: number;
    nome: string; quantidade: number; unidade: string }[]>`
    SELECT rp.data::text AS data, rp.receita_id, rp.porcoes, r.porcoes_base, ri.nome, ri.quantidade, ri.unidade
    FROM refeicoes_planeadas rp
    JOIN receitas r ON r.id = rp.receita_id
    JOIN receita_ingredientes ri ON ri.receita_id = rp.receita_id
    WHERE rp.data >= ${inicio} AND rp.data < ${fim}`;
  const cache = (await precosMaisBaratos(sms)).melhor;

  // Semanas iguais às do calendário: segunda a domingo, cortadas aos limites do mês.
  const semanas = new Map<string, { inicio: string; fim: string; custo: number; ingredientes: number; com_preco: number; refeicoes: Set<string> }>();
  const ultimo = new Date(Date.UTC(ano, mes, 0));
  for (let d = new Date(Date.UTC(ano, mes - 1, 1)); d <= ultimo; d.setUTCDate(d.getUTCDate() + 1)) {
    const seg = new Date(d); seg.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const k = iso(seg);
    const s = semanas.get(k) ?? { inicio: iso(d), fim: iso(d), custo: 0, ingredientes: 0, com_preco: 0, refeicoes: new Set<string>() };
    s.fim = iso(d);
    semanas.set(k, s);
  }
  for (const r of rows) {
    const d = new Date(r.data + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const s = semanas.get(iso(d));
    if (!s) continue;
    const fatorPorcoes = (r.porcoes || r.porcoes_base || 1) / (r.porcoes_base || 1);
    const c = custoCentimos(cache.get(chavePreco(r.nome, r.unidade)), Number(r.quantidade) * fatorPorcoes);
    s.ingredientes++;
    s.refeicoes.add(r.data + '|' + r.receita_id);
    if (c != null) { s.custo += c; s.com_preco++; }
  }

  const orcSemanalCent = Math.round(prefs.orcamento_semanal * 100);
  const lista = [...semanas.values()].map((s) => ({
    inicio: s.inicio, fim: s.fim,
    custo: s.custo / 100,
    refeicoes: s.refeicoes.size,
    cobertura: s.ingredientes ? Math.round(s.com_preco / s.ingredientes * 100) : null,
    orcamento: orcSemanalCent ? Math.round(orcSemanalCent * ((Date.parse(s.fim) - Date.parse(s.inicio)) / 86400000 + 1) / 7) / 100 : null,
  }));
  const totalCent = lista.reduce((t, s) => t + Math.round(s.custo * 100), 0);

  const anoMes = `${ano}-${String(mes).padStart(2, '0')}`;
  let supermercadoReal: { limite: number; gasto: number; pct: number | null } | null = null;
  try {
    const consumo = await dadosConsumoMes(anoMes);
    // deno-lint-ignore no-explicit-any
    const cat = consumo.categorias.find((c: any) => /supermercado|alimenta/i.test(c.categoria_nome));
    if (cat) supermercadoReal = { limite: cat.limite, gasto: cat.gasto, pct: cat.pct };
  } catch { /* sem dados financeiros: mostra só a estimativa */ }

  return json({
    mes: anoMes, supermercado: sms[0] ?? null, supermercados: sms,
    preco_do_site: sms.some((s) => (SUPERMERCADOS_COM_SITE as readonly string[]).includes(s)),
    orcamento_semanal: prefs.orcamento_semanal || null,
    semanas: lista, total: totalCent / 100, supermercado_real: supermercadoReal,
  });
}

// ── Ficha da receita: custo, macros e passos (a IA completa o que falta, uma vez) ──

interface ReceitaFicha {
  id: number; nome: string; acompanhamento: string | null; porcoes_base: number; notas: string | null;
  link_cookidoo: string | null; passos: string | null; tempo_min: number | null; kcal: number | null;
  proteina_g: number | null; hidratos_g: number | null; gordura_g: number | null; equipamentos: string | null;
}

async function fichaJson(r: ReceitaFicha) {
  const prefs = await lerPreferencias();
  const ings = await sql<{ nome: string; quantidade: number; unidade: string }[]>`
    SELECT nome, quantidade, unidade FROM receita_ingredientes WHERE receita_id = ${r.id} ORDER BY id`;
  const cache = (await precosMaisBaratos(prefs.supermercados)).melhor;
  let total = 0, comPreco = 0;
  const ingredientes = ings.map((i) => {
    const p = cache.get(chavePreco(i.nome, i.unidade));
    const c = custoCentimos(p, Number(i.quantidade));
    if (c != null) { total += c; comPreco++; }
    return { nome: i.nome, quantidade: Number(i.quantidade), unidade: i.unidade,
      custo: c != null ? c / 100 : null, produto: p?.produto ?? null, url: p?.url ?? null, fonte: p?.fonte ?? null,
      supermercado: p?.supermercado ?? null };
  });
  let passos: { texto: string; minutos: number | null; ingredientes: string[]; bimby?: unknown }[] = [];
  try { passos = r.passos ? JSON.parse(r.passos) : []; } catch { passos = []; }
  return {
    id: r.id, nome: r.nome, acompanhamento: r.acompanhamento, porcoes_base: r.porcoes_base, notas: r.notas,
    link_cookidoo: r.link_cookidoo, tempo_min: r.tempo_min,
    macros: r.kcal != null ? { kcal: r.kcal, proteina_g: r.proteina_g, hidratos_g: r.hidratos_g, gordura_g: r.gordura_g } : null,
    equipamentos: lista(r.equipamentos), passos, passos_bimby: passos.some((p) => 'bimby' in p), ingredientes,
    custo_total: comPreco ? total / 100 : null,
    custo_porcao: comPreco && r.porcoes_base ? Math.round(total / r.porcoes_base) / 100 : null,
    cobertura_precos: ingredientes.length ? Math.round(comPreco / ingredientes.length * 100) : null,
    supermercado: prefs.supermercado, supermercados: prefs.supermercados,
  };
}

export async function receitaFicha(id: number): Promise<Response> {
  const [r] = await sql<ReceitaFicha[]>`SELECT * FROM receitas WHERE id = ${id}`;
  if (!r) return erro('Receita não encontrada.', 404);
  return json(await fichaJson(r));
}

export async function receitaCompletar(id: number): Promise<Response> {
  const [r] = await sql<ReceitaFicha[]>`SELECT * FROM receitas WHERE id = ${id}`;
  if (!r) return erro('Receita não encontrada.', 404);
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return erro('ANTHROPIC_API_KEY não configurada');
  const prefs = await lerPreferencias();
  const ings = await sql<{ nome: string; quantidade: number; unidade: string }[]>`
    SELECT nome, quantidade, unidade FROM receita_ingredientes WHERE receita_id = ${id} ORDER BY id`;

  const outros = prefs.equipamentos.filter((e) => !/bimby/i.test(e));
  const system = `És um chef português especialista em Bimby TM6 (Thermomix) e escreves receitas para a fazer na Bimby.
REGRAS:
- Toda a preparação que a Bimby consegue fazer é feita na Bimby: picar, refogar, cozer, estufar, cozinhar a vapor (Varoma
  e cesto), amassar, triturar, emulsionar. Usa a linguagem do Cookidoo: "Coloque no copo...", "Pique 5 seg/vel 5",
  "Raspe as paredes do copo com a espátula", "Refogue 3 min/120°C/vel 1", "Programe 20 min/100°C/colher inversa/vel colher",
  "Coloque o Varoma na posição", "Retire a tampa copo medidor", "Insira o cesto".
- Só usa outro equipamento quando a Bimby não serve (ex: alourar no forno ou grelhar). Outros disponíveis: ${outros.join(', ') || 'fogão e forno'}.
- Respeita a capacidade do copo (máx. 2,2 l) e começa sempre pelo que pica a seco.
- Português europeu, frases curtas, um passo por acção na Bimby. Sem emojis.
Devolve EXCLUSIVAMENTE JSON:
{"tempo_min": 35, "kcal": 520, "proteina_g": 32, "hidratos_g": 48, "gordura_g": 18,
 "equipamentos": ["Bimby TM6"],
 "passos": [{"texto": "Coloque no copo a cebola e o alho e pique 5 seg/vel 5.", "ingredientes": ["cebola", "alho"],
   "bimby": {"tempo_seg": 5, "temperatura": null, "velocidade": "5", "inversa": false, "acessorio": null},
   "minutos": null}]}
- "bimby": só nos passos feitos na Bimby, senão null. "tempo_seg" em segundos (3 min = 180). "temperatura": "37°C".."120°C"
  ou "Varoma" ou null. "velocidade": "colher", "1".."10" ou "Turbo". "inversa": true se colher inversa.
  "acessorio": "Varoma", "cesto", "borboleta" ou null.
- "minutos": só em passos FORA da Bimby com espera cronometrável (ex: forno 25), senão null.
- Macros por porção. "ingredientes" do passo: nomes exactamente como na lista de ingredientes.`;
  const user = JSON.stringify({ nome: r.nome, acompanhamento: r.acompanhamento, porcoes: r.porcoes_base, notas: r.notas,
    ingredientes: ings });

  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: 2500, system: [{ type: 'text', text: system }],
      messages: [{ role: 'user', content: user }] }),
  });
  if (!resp.ok) return erro(`Não foi possível completar a receita (Claude ${resp.status}).`, 502);
  const data = await resp.json();
  const raw = String(data.content?.[0]?.text ?? '').trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
  let d: { tempo_min?: number; kcal?: number; proteina_g?: number; hidratos_g?: number; gordura_g?: number;
    equipamentos?: string[]; passos?: { texto: string; minutos?: number | null; ingredientes?: string[];
      bimby?: { tempo_seg?: number; temperatura?: string | null; velocidade?: string | number | null; inversa?: boolean; acessorio?: string | null } | null }[] };
  try { d = JSON.parse(raw); } catch { return erro('A IA devolveu uma resposta inválida. Tenta de novo.', 502); }
  const passos = (d.passos ?? []).filter((p) => p && p.texto).map((p) => {
    const b = p.bimby;
    return {
      texto: String(p.texto), minutos: p.minutos ? Math.round(Number(p.minutos)) : null,
      ingredientes: Array.isArray(p.ingredientes) ? p.ingredientes.map(String) : [],
      bimby: b ? {
        tempo_seg: b.tempo_seg ? Math.round(Number(b.tempo_seg)) : null,
        temperatura: b.temperatura ? String(b.temperatura) : null,
        velocidade: b.velocidade != null ? String(b.velocidade) : null,
        inversa: Boolean(b.inversa), acessorio: b.acessorio ? String(b.acessorio) : null,
      } : null,
    };
  });
  if (!passos.length) return erro('A IA não devolveu passos. Tenta de novo.', 502);
  const num = (v: unknown) => (v == null || isNaN(Number(v)) ? null : Number(v));
  const [act] = await sql<ReceitaFicha[]>`
    UPDATE receitas SET passos = ${JSON.stringify(passos)}, tempo_min = ${num(d.tempo_min)}, kcal = ${num(d.kcal)},
      proteina_g = ${num(d.proteina_g)}, hidratos_g = ${num(d.hidratos_g)}, gordura_g = ${num(d.gordura_g)},
      equipamentos = ${JSON.stringify(d.equipamentos ?? [])}
    WHERE id = ${id} RETURNING *`;
  return json(await fichaJson(act));
}
