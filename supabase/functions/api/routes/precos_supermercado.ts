// Leitura de preços nos sites dos supermercados (pesquisa pública, sem login).
// Só Auchan e Continente expõem preço por kg/l/un na listagem de pesquisa; os restantes
// (Mercadona bloqueia, Lidl sem mercearia online, Pingo Doce sem pesquisa aberta) ficam
// com estimativa da IA, marcada como tal.

export interface ProdutoSite {
  nome: string;
  id: string;
  preco_centimos: number;          // preço da embalagem/unidade de venda
  preco_base_centimos: number | null; // preço por unidade base (kg, l ou un)
  unidade_base: 'kg' | 'l' | 'un' | null;
  url: string;
}

export const SUPERMERCADOS_COM_SITE = ['auchan', 'continente'] as const;

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128 Safari/537.36';

const ACENTOS: Record<string, string> = { a: 'a', e: 'e', i: 'i', o: 'o', u: 'u', c: 'c', n: 'n' };
const MARCAS: Record<string, string> = { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', cedil: '\u0327', uml: '\u0308' };

function desescapar(s: string): string {
  return s
    .replace(/&([A-Za-z])(acute|grave|circ|tilde|cedil|uml);/g, (m, l: string, k: string) =>
      ACENTOS[l.toLowerCase()] ? (l + MARCAS[k]).normalize('NFC') : m)
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCharCode(Number(n)))
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&euro;/g, '€').replace(/&nbsp;/g, ' ');
}

function centimos(v: string | number): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));
  return Math.round(n * 100);
}

function unidadeBase(u: string): 'kg' | 'l' | 'un' | null {
  const x = u.toLowerCase();
  if (x === 'kg') return 'kg';
  if (x === 'l' || x === 'lt') return 'l';
  if (x === 'un' || x === 'unid' || x === 'dz') return 'un';
  return null;
}

export function lerAuchan(html: string): ProdutoSite[] {
  const out: ProdutoSite[] = [];
  const blocos = html.split('data-gtm-new="').slice(1);
  for (const b of blocos) {
    const fim = b.indexOf('"');
    let info: Record<string, string>;
    try { info = JSON.parse(desescapar(b.slice(0, fim))); } catch { continue; }
    if (!info.item_name || !info.price) continue;
    const resto = b.slice(fim, fim + 12000);
    const href = resto.match(/href="(\/pt\/[^"]+?\.html)"/);
    // Produtos ao peso ("... KG"): o preço é o de uma porção de `quantity` kg, não o do kg.
    const qtd = parseFloat(String(info.quantity ?? ''));
    const aoPeso = /\bKG$/i.test(info.item_name.trim()) && qtd > 0;
    const medida = resto.match(/auc-measures--price-per-unit">([^<]*)</);
    const pb = medida ? medida[1].match(/([\d.,]+)\s*(?:&euro;|€)\s*\/\s*([A-Za-z]+)/) : null;
    const base = aoPeso ? 'kg' : (pb ? unidadeBase(pb[2]) : null);
    out.push({
      nome: desescapar(info.item_name), id: String(info.item_id ?? ''),
      preco_centimos: centimos(info.price),
      preco_base_centimos: aoPeso ? Math.round(centimos(info.price) / qtd) : (pb && base ? centimos(pb[1]) : null),
      unidade_base: base,
      url: href ? 'https://www.auchan.pt' + href[1] : 'https://www.auchan.pt/pt/pesquisa?q=' + encodeURIComponent(info.item_name),
    });
  }
  return dedupe(out);
}

export function lerContinente(html: string): ProdutoSite[] {
  const out: ProdutoSite[] = [];
  const blocos = html.split("data-product-tile-impression='").slice(1);
  for (const b of blocos) {
    const fim = b.indexOf("'");
    let info: Record<string, unknown>;
    try { info = JSON.parse(desescapar(b.slice(0, fim))); } catch { continue; }
    if (!info.name || info.price == null) continue;
    const resto = b.slice(fim, fim + 9000);
    const href = resto.match(/href="(https:\/\/www\.continente\.pt\/produto\/[^"]+?\.html)"/);
    const texto = desescapar(resto.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
    const pb = texto.match(/(\d+)\s*,\s*(\d{2})\s*€\s*\/\s*(kg|lt|l|un|dz)\b/i);
    const base = pb ? unidadeBase(pb[3]) : null;
    out.push({
      nome: String(info.name), id: String(info.id ?? ''),
      preco_centimos: centimos(info.price as number),
      preco_base_centimos: pb && base ? Number(pb[1]) * 100 + Number(pb[2]) : null,
      unidade_base: base,
      url: href ? href[1] : 'https://www.continente.pt/pesquisa/?q=' + encodeURIComponent(String(info.name)),
    });
  }
  return dedupe(out);
}

function dedupe(lista: ProdutoSite[]): ProdutoSite[] {
  const vistos = new Set<string>();
  return lista.filter((p) => {
    const k = p.id || p.nome;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
}

export async function procurarNoSite(supermercado: string, termo: string): Promise<ProdutoSite[]> {
  const q = encodeURIComponent(termo);
  const url = supermercado === 'auchan' ? `https://www.auchan.pt/pt/pesquisa?q=${q}`
    : supermercado === 'continente' ? `https://www.continente.pt/pesquisa/?q=${q}` : null;
  if (!url) return [];
  const resp = await fetch(url, {
    headers: { 'user-agent': UA, 'accept-language': 'pt-PT,pt;q=0.9', accept: 'text/html' },
    signal: AbortSignal.timeout(15000),
  });
  if (!resp.ok) throw new Error(`${supermercado} ${resp.status}`);
  const html = await resp.text();
  return (supermercado === 'auchan' ? lerAuchan(html) : lerContinente(html)).slice(0, 12);
}
