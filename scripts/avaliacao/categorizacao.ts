// Avaliacao da categorizacao IA contra as correccoes do utilizador (respostas certas).
// Cada caso testado e escondido dos exemplos (senao o resultado sai falsamente bom).
// Uso: set -a; source .env; set +a; SUPABASE_DB_URL=$DATABASE_URL deno run -A scripts/avaliacao/categorizacao.ts [n=100] [semente=7]
import { sql } from '../../supabase/functions/_shared/db.ts';
import { carregarCorreccoes, categorizarBatchClaude, type CatRow } from '../../supabase/functions/_shared/categorizador.ts';

const N = Number(Deno.args[0] ?? 100), SEMENTE = Number(Deno.args[1] ?? 7);
let s = SEMENTE;
const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);

const cats = await sql<CatRow[]>`SELECT id, nome, tipo FROM categorias`;
const todas = await sql<{ padrao_norm: string; nome: string; tipo: string; sistema: boolean }[]>`
  SELECT r.padrao_norm, c.nome, c.tipo, c.sistema FROM regras_categoria r JOIN categorias c ON c.id = r.categoria_id
  WHERE r.origem = 'manual' ORDER BY r.padrao_norm`;
const amostra = [...todas].map((x) => ({ x, k: rnd() })).sort((a, b) => a.k - b.k).slice(0, N).map((a) => a.x);
const correccoes = await carregarCorreccoes();
// transferencias para pessoas: o utilizador classifica pelo motivo, que nao se le no descritivo
const PESSOA = (p: string) => /^trf (imed|imediata|mbway)/.test(p);
const nomeDe = new Map(cats.map((c) => [c.id, c.nome]));

async function correr(comExemplos: boolean) {
  const erros: string[] = [];
  let certos = 0, certosSemTrf = 0;
  for (let i = 0; i < amostra.length; i += 25) {
    const lote = amostra.slice(i, i + 25);
    const escondidos = new Set(lote.map((l) => l.padrao_norm));
    const ex = comExemplos ? correccoes.filter((c) => !escondidos.has(c.padrao_norm)) : [];
    const sentidos = lote.map((l) => (l.sistema ? '' : l.tipo));
    const r = await categorizarBatchClaude(lote.map((l) => l.padrao_norm), cats, sentidos, ex);
    for (const l of lote) {
      const obtido = r[l.padrao_norm] ? nomeDe.get(r[l.padrao_norm].categoria_id) : '(sem resposta)';
      if (obtido === l.nome) { certos++; if (!PESSOA(l.padrao_norm)) certosSemTrf++; }
      else erros.push(`  ${l.padrao_norm.slice(0, 50).padEnd(50)} certo: ${l.nome.padEnd(28)} IA: ${obtido}`);
    }
  }
  return { certos, certosSemTrf, erros };
}

const sem = await correr(false), com = await correr(true);
const pct = (n: number) => `${((n / amostra.length) * 100).toFixed(1)}%`;
console.log(`Amostra: ${amostra.length} de ${todas.length} correcções (semente ${SEMENTE})`);
const nOutros = amostra.filter((l) => !PESSOA(l.padrao_norm)).length;
const pctO = (n: number) => `${((n / nOutros) * 100).toFixed(1)}%`;
console.log(`Sem exemplos: ${sem.certos}/${amostra.length} (${pct(sem.certos)}) | sem transf. a pessoas: ${sem.certosSemTrf}/${nOutros} (${pctO(sem.certosSemTrf)})`);
console.log(`Com exemplos: ${com.certos}/${amostra.length} (${pct(com.certos)}) | sem transf. a pessoas: ${com.certosSemTrf}/${nOutros} (${pctO(com.certosSemTrf)})`);
console.log(`\nErros com exemplos:\n${com.erros.join('\n')}`);
Deno.exit(0);
