// Ponte do Flask local para o codigo da Edge Function: corre a rota pedida e escreve o JSON
// no stdout. O relatorio mensal so existe em TypeScript; assim o Flask nao duplica a logica.
// Uso: deno run -A scripts/edge_local.ts relatorio-mensal/2026-10
import { relatorioMensal } from '../supabase/functions/api/routes/relatorio.ts';
import { lerOrcamentoAnual } from '../supabase/functions/api/routes/orcamento_anual.ts';
import { leituraAnual, relatorioAnual } from '../supabase/functions/api/routes/relatorio_anual.ts';
import { resumoMeses } from '../supabase/functions/api/routes/analise.ts';
import { balanco } from '../supabase/functions/api/routes/balanco.ts';
import { planoObjectivo } from '../supabase/functions/api/routes/objectivo.ts';
import { desempenho } from '../supabase/functions/api/routes/desempenho.ts';
import { listar as listarDecisoes } from '../supabase/functions/api/routes/decisoes.ts';

const seg = (Deno.args[0] ?? '').split('/').filter(Boolean);
let resp: Response | null = null;
if (seg[0] === 'relatorio-mensal' && seg[1] === 'resumo') resp = await resumoMeses();
else if (seg[0] === 'patrimonio' && seg[1] === 'balanco') resp = await balanco();
else if (seg[0] === 'objetivos' && seg[1] === 'plano') resp = await planoObjectivo();
else if (seg[0] === 'investimentos' && seg[1] === 'desempenho') resp = await desempenho();
else if (seg[0] === 'investimentos' && seg[1] === 'decisoes') resp = await listarDecisoes();
else if (seg[0] === 'orcamento-anual' && /^\d{4}$/.test(seg[1] ?? '')) resp = await lerOrcamentoAnual(seg[1]);
else if (seg[0] === 'relatorio-anual' && seg[2] === 'leitura') resp = await leituraAnual(seg[1]);
else if (seg[0] === 'relatorio-anual' && /^\d{4}$/.test(seg[1] ?? '')) resp = await relatorioAnual(seg[1]);
else if (seg[0] === 'relatorio-mensal' && /^\d{4}-\d{2}$/.test(seg[1] ?? '')) resp = await relatorioMensal(seg[1]);

if (!resp) {
  await Deno.stdout.write(new TextEncoder().encode(JSON.stringify({ erro: `rota nao suportada: ${seg.join('/')}` })));
  Deno.exit(2);
}
await Deno.stdout.write(new TextEncoder().encode(await resp.text()));
Deno.exit(resp.ok ? 0 : 1);
