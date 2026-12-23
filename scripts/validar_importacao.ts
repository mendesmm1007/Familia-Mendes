// Corre extractos pelo MESMO caminho da importacao real (metodo B da validacao):
// PDF -> prepararPdf/sanitizarPdf -> interpretarExtracto (Cetelem deterministico,
// restantes via IA); Excel -> conversao identica a do browser (excelParaCsv lida
// de templates/importar.html, SheetJS 0.20.3) -> interpretarExtracto.
//
// Uso: deno run -A scripts/validar_importacao.ts <entrada.json> <saida.json> [paralelo]
//   entrada.json: [{"ficheiro": "...", "conta": "santander"}, ...]
// Variaveis: ANTHROPIC_API_KEY, PDF_PASSWORDS (o .env do projecto), SUPABASE_DB_URL (nao usada).
import * as XLSX from 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs';

const raiz = decodeURIComponent(new URL('..', import.meta.url).pathname);
const imp = await import(`${raiz}supabase/functions/api/routes/importacao.ts`);

// A conversao Excel->CSV do browser, extraida do template (mesmo codigo que o utilizador corre).
const tpl = await Deno.readTextFile(`${raiz}templates/importar.html`);
const ini = tpl.indexOf('function folhasParaCsv(XLSX, wb) {');
const fim = tpl.indexOf('\nasync function xlsxParaCsv', ini);
// deno-lint-ignore no-explicit-any
const { ehExcel, excelParaCsv } = new Function(`${tpl.slice(ini, fim)}; return { ehExcel, excelParaCsv };`)() as { ehExcel: (b: Uint8Array, nome: string) => boolean; excelParaCsv: (x: any, b: Uint8Array, nome: string) => string };

const [entrada, saida, par] = Deno.args;
const lista: { ficheiro: string; conta: string }[] = JSON.parse(await Deno.readTextFile(entrada));
const paralelo = Number(par ?? 4);
// deno-lint-ignore no-explicit-any
const resultados: any[] = new Array(lista.length);

async function um(i: number) {
  const { ficheiro, conta } = lista[i];
  const t0 = Date.now();
  try {
    let bytes = await Deno.readFile(ficheiro);
    let texto: string | null = null;
    // Mesma decisao do browser: o que ele nao converte tambem aqui segue por converter.
    if (ehExcel(bytes, ficheiro)) {
      bytes = new TextEncoder().encode(excelParaCsv(XLSX, bytes, ficheiro));
    } else {
      const prep = await imp.prepararPdf(imp.sanitizarPdf(bytes), Deno.env.get('PDF_PASSWORDS')?.split(',')[0] ?? '');
      bytes = prep.buf;
      texto = prep.texto;
    }
    const mt = imp.mediaType(bytes);
    const r = await imp.interpretarExtracto(bytes, mt, texto, conta);
    const res = r.resultado ?? {};
    resultados[i] = {
      ficheiro, conta_pedida: conta, conta: r.conta, erro: res.erro ?? null, segundos: Math.round((Date.now() - t0) / 1000),
      leitor: res.leitor ?? null, falhas: r.falhas ?? [],
      transacoes: (res.transacoes ?? []).map((t: { data: string; descricao: string; valor: number }) => ({ data: t.data, descricao: t.descricao, valor: t.valor })),
      saldo_inicial: imp.saldoNormalizado(r.conta, res.saldo_inicial_detectado),
      saldo_final: imp.saldoNormalizado(r.conta, res.saldo_final_detectado),
      periodo_inicio: res.periodo_inicio ?? null, periodo_fim: res.periodo_fim ?? null,
    };
  } catch (e) {
    resultados[i] = { ficheiro, conta_pedida: conta, erro: String(e).slice(0, 300), transacoes: [] };
  }
  const r_ = resultados[i];
  console.log(`${String(i + 1).padStart(2)}/${lista.length} ${r_.erro ? 'ERRO' : r_.falhas?.length ? 'RECUSADO' : 'ok  '} ${(r_.leitor ?? '-').padEnd(15)} ${r_.segundos ?? '-'}s ${ficheiro.split('/').pop()}${r_.falhas?.length ? ' :: ' + r_.falhas.join('; ') : ''}`);
}

let proximo = 0;
await Promise.all(Array.from({ length: paralelo }, async () => {
  while (proximo < lista.length) await um(proximo++);
}));
await Deno.writeTextFile(saida, JSON.stringify(resultados, null, 1));
Deno.exit(0);
