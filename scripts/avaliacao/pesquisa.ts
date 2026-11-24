// Avaliacao da pesquisa em linguagem natural: 20 perguntas fixas com os filtros esperados.
// "Hoje" fixo (2026-11-24) para as datas relativas nao mudarem com o tempo.
// Uso: set -a; source .env; set +a; SUPABASE_DB_URL=$DATABASE_URL deno run -A scripts/avaliacao/pesquisa.ts
import { sql } from '../../supabase/functions/_shared/db.ts';
import { interpretarPesquisa } from '../../supabase/functions/api/routes/pesquisa.ts';

const HOJE = '2026-11-24';
type Esperado = { cats?: string[]; catsAlt?: string[]; tipo?: string | null; ini?: (string | null)[]; fim?: (string | null)[]; min?: number | null; max?: number | null; desc?: string; conta?: string | null };
const CASOS: [string, Esperado][] = [
  ['alimentação este mês', { cats: ['Alimentação', 'Restaurantes/Cafés'], ini: ['2026-11-01'], fim: [null, '2026-11-24', '2026-11-30'] }],
  ['restaurantes acima de 30 euros', { cats: ['Restaurantes/Cafés'], min: 30 }],
  ['gasóleo em outubro', { cats: ['Gasóleo'], ini: ['2026-10-01'], fim: ['2026-10-31'] }],
  ['quanto recebi de salário este ano', { cats: ['Salário Hospital'], tipo: 'entrada', ini: ['2026-01-01'] }],
  ['compras no continente', { desc: 'continente' }],
  ['despesas entre 100 e 500 euros', { tipo: 'saida', min: 100, max: 500 }],
  ['movimentos do cartão bankinter', { conta: 'bankinter_cc' }],
  ['gastos no cartão de crédito santander em setembro', { conta: 'credito_santander', ini: ['2026-09-01'], fim: ['2026-09-30'] }],
  ['portagens e estacionamento', { cats: ['Portagens', 'Estacionamento', 'Estacionamento Hospital'], catsAlt: ['Portagens', 'Estacionamento'] }],
  ['take-away do último trimestre', { cats: ['Take-away'], ini: ['2026-08-01', '2026-08-24', '2026-09-01'], fim: [null, '2026-10-31', '2026-11-24'] }],
  ['entradas superiores a 1000 euros', { tipo: 'entrada', min: 1000 }],
  ['subscrições', { cats: ['Subscrições'] }],
  ['pagamentos à empregada em 2026', { cats: ['Empregada'], ini: ['2026-01-01'], fim: ['2026-12-31', null, '2026-11-24'] }],
  ['uber eats', { desc: 'uber' }],
  ['farmácia menos de 20 euros', { cats: ['Saúde/Farmácia'], max: 20 }],
  ['viagens em agosto', { cats: ['Viagens'], ini: ['2026-08-01'], fim: ['2026-08-31'] }],
  ['transferências para terceiros este mês', { cats: ['Transferências para Terceiros'], ini: ['2026-11-01'] }],
  ['roupa dos miúdos', { cats: ['Roupa e brinquedos (filhos)'] }],
  ['seguros', { cats: ['Seguro Carro', 'Seguro iPhone', 'Seguro Vida + Multiriscos'] }],
  ['movimentos da conta bpi', { conta: 'bpi' }],
];

const cats = await sql<{ id: number; nome: string }[]>`SELECT id, nome FROM categorias`;
const nome = new Map(cats.map((c) => [c.id, c.nome]));
let certos = 0;
for (const [q, e] of CASOS) {
  const { filtros: f, erro } = await interpretarPesquisa(q, HOJE);
  const falhas: string[] = [];
  if (erro) falhas.push(`erro ${erro}`);
  const obtCats = [...new Set(((f.categoria_ids ?? []) as number[]).map((i) => nome.get(i)))].sort();
  if (e.cats && JSON.stringify(obtCats) !== JSON.stringify([...e.cats].sort()) && !(e.catsAlt && JSON.stringify(obtCats) === JSON.stringify([...e.catsAlt].sort()))) falhas.push(`categorias ${obtCats.join(', ') || '-'}`);
  if (e.tipo !== undefined && (f.tipo ?? null) !== e.tipo) falhas.push(`tipo ${f.tipo}`);
  if (e.ini && !e.ini.includes(f.data_inicio ?? null)) falhas.push(`início ${f.data_inicio}`);
  if (e.fim && !e.fim.includes(f.data_fim ?? null)) falhas.push(`fim ${f.data_fim}`);
  if (e.min !== undefined && Math.abs(f.valor_min ?? NaN) !== e.min) falhas.push(`mín ${f.valor_min}`);
  if (e.max !== undefined && Math.abs(f.valor_max ?? NaN) !== e.max) falhas.push(`máx ${f.valor_max}`);
  if (e.desc && !String(f.descricao_contains ?? '').toLowerCase().includes(e.desc)) falhas.push(`descrição ${f.descricao_contains}`);
  if (e.conta !== undefined && (f.conta ?? null) !== e.conta) falhas.push(`conta ${f.conta}`);
  if (!falhas.length) certos++;
  else console.log(`  FALHA "${q}": ${falhas.join('; ')}`);
}
console.log(`\nPesquisa: ${certos}/${CASOS.length} certas`);
Deno.exit(0);
