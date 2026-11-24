// Ponto da situacao da app num so sitio: corre as funcoes da Edge Function localmente
// contra a BD (sem login) e imprime JSON com o que pede accao. Usado pela skill /por-tratar.
// Uso: set -a; source .env; set +a; SUPABASE_DB_URL=$DATABASE_URL deno run -A scripts/por_tratar.ts
import * as ext from '../supabase/functions/api/routes/extras.ts';
import * as fc from '../supabase/functions/api/routes/forecast.ts';
import * as orc from '../supabase/functions/api/routes/orcamentos.ts';
import * as analise from '../supabase/functions/api/routes/analise.ts';
import { semana } from '../supabase/functions/api/routes/semana.ts';
import { estadoDados } from '../supabase/functions/api/routes/dados.ts';
import { irsAno } from '../supabase/functions/api/routes/irs.ts';
import { categoriasARever } from '../supabase/functions/_shared/categorizador.ts';

const hoje = new Date().toISOString().slice(0, 10);
const u = (p: string) => new URL('http://local/api/' + p);
// deno-lint-ignore no-explicit-any
async function parte(nome: string, f: () => Promise<any>) {
  try {
    const r = await f();
    return [nome, r instanceof Response ? await r.json() : r];
  } catch (e) {
    return [nome, { erro: String(e).slice(0, 200) }];
  }
}
const partes = await Promise.all([
  parte('extractos_em_falta', () => ext.extratosEmFalta()),
  parte('categorias_a_confirmar', () => categoriasARever(50)),
  parte('orcamento_mes', () => orc.consumoMes(hoje.slice(0, 7))),
  parte('forecast_mes', () => fc.forecastMes()),
  parte('proximos_debitos', () => fc.calendario(u('calendario-debitos?dias=14'))),
  parte('esta_semana_empresas', () => semana()),
  parte('estado_dados', () => estadoDados()),
  parte('investimentos_plano', () => analise.analiseInvestimentos()),
  parte('irs_ano', () => irsAno(Number(hoje.slice(0, 4)))),
]);
// so o que pede accao, para o resumo caber numa leitura
// deno-lint-ignore no-explicit-any
const d: any = Object.fromEntries(partes);
// deno-lint-ignore no-explicit-any
const so = (o: any, ks: string[]) => (o && !o.erro ? Object.fromEntries(ks.filter((k) => k in o).map((k) => [k, o[k]])) : o);
const orcCats = d.orcamento_mes?.categorias ?? [];
// deno-lint-ignore no-explicit-any
const lin = (c: any) => ({ categoria: c.categoria_nome, gasto: c.gasto, limite: c.limite, pct: c.pct });
const out = {
  hoje,
  extractos_em_falta: so(d.extractos_em_falta, ['total_em_falta_urgente', 'total_em_curso', 'lista_accionavel']),
  categorias_a_confirmar: d.categorias_a_confirmar,
  orcamento_mes: d.orcamento_mes?.erro ? d.orcamento_mes : {
    // deno-lint-ignore no-explicit-any
    acima_do_limite: orcCats.filter((c: any) => c.limite && c.pct >= 100).map(lin),
    // deno-lint-ignore no-explicit-any
    perto_do_limite: orcCats.filter((c: any) => c.limite && c.pct >= 80 && c.pct < 100).map(lin),
  },
  forecast_mes: so(d.forecast_mes, ['dias_restantes', 'gasto_acumulado', 'ritmo_diario', 'projeccao_fim_mes', 'media_meses_anteriores', 'desvio_pct']),
  proximos_debitos: so(d.proximos_debitos, ['desde', 'ate', 'total', 'eventos']),
  esta_semana_empresas: d.esta_semana_empresas,
  // deno-lint-ignore no-explicit-any
  estado_dados: d.estado_dados?.erro ? d.estado_dados : { resumo: d.estado_dados?.resumo, problemas: (d.estado_dados?.itens ?? []).filter((i: any) => i.estado !== 'ok') },
  investimentos: d.investimentos_plano?.erro ? d.investimentos_plano : {
    situacao: d.investimentos_plano?.situacao, alertas: d.investimentos_plano?.alertas, sugestoes: d.investimentos_plano?.sugestoes,
    limites_excedidos: d.investimentos_plano?.realocacao?.estado,
  },
  irs_ano: so(d.irs_ano, ['ano', 'avisos', 'imposto_estimado_a_pagar', 'mais_valias']),
};
console.log(JSON.stringify(out));
Deno.exit(0);
