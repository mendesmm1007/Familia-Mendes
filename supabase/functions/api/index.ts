// Backend REST unico em Edge Function — espelha o url_prefix='/api' do Flask.
// Router por (metodo, path). Cada lote de endpoints vive em ./routes/*.
import { preflight } from '../_shared/cors.ts';
import { json, erro } from '../_shared/http.ts';
import { irsAno } from './routes/irs.ts';
import { categoriasARever } from '../_shared/categorizador.ts';
import { verificarAuth } from '../_shared/auth.ts';
import * as cats from './routes/categorias.ts';
import * as dash from './routes/dashboard.ts';
import * as nw from './routes/networth_fire.ts';
import * as fin from './routes/financas.ts';
import * as fc from './routes/forecast.ts';
import * as agr from './routes/agrupamentos.ts';
import * as tx from './routes/transacoes.ts';
import * as cc from './routes/cartoes.ts';
import * as orc from './routes/orcamentos.ts';
import * as aud from './routes/auditoria.ts';
import * as inv from './routes/investimentos.ts';
import * as pat from './routes/patrimonio.ts';
import * as bens from './routes/bens.ts';
import * as bal from './routes/balanco.ts';
import { planoObjectivo } from './routes/objectivo.ts';
import { comportamento } from './routes/comportamento.ts';
import { desempenho } from './routes/desempenho.ts';
import * as ext from './routes/extras.ts';
import * as acoes from './routes/acoes.ts';
import * as imp from './routes/importacao.ts';
import * as pair from './routes/pairing.ts';
import * as trf from './routes/transferencias.ts';
import * as dev from './routes/devolucoes.ts';
import * as wk from './routes/workolic.ts';
import * as casa from './routes/casa.ts';
import * as casaPlano from './routes/casa_plano.ts';
import { pesquisaSemantica } from './routes/pesquisa.ts';
import { narrativaMes } from './routes/narrativa.ts';
import { gerarCoach } from './routes/coach.ts';
import { relatorioMensal } from './routes/relatorio.ts';
import { leituraAnual, relatorioAnual } from './routes/relatorio_anual.ts';
import { gravarOrcamentoAnual, lerOrcamentoAnual } from './routes/orcamento_anual.ts';
import * as analise from './routes/analise.ts';
import * as observacao from './routes/observacao.ts';
import { radar } from './routes/radar.ts';
import * as decisoes from './routes/decisoes.ts';
import * as contexto from './routes/contexto.ts';
import { fundamentais, gravarAjusteNiveis } from './routes/fundamentais.ts';
import { tecnico } from './routes/tecnico.ts';
import { resultados } from './routes/resultados.ts';
import { raiox } from './routes/raiox.ts';
import { mapa, semana } from './routes/semana.ts';
import { fecho, fechos } from './routes/fecho.ts';
import * as aAnalisar from './routes/a_analisar.ts';
import { estadoDados } from './routes/dados.ts';
import * as custodia from './routes/custodia.ts';
import { avaliacaoCompras, gravarRevisao, lerRevisao, listarRevisoes } from './routes/revisao_anual.ts';
import { insiders } from './routes/insiders.ts';
import { creditoRevisao } from './routes/credito_revisao.ts';
import { gravarTese, listarTeses } from './routes/teses.ts';
import { gravarParametro, listarParametros, reporParametro } from '../_shared/parametros.ts';

async function body(req: Request): Promise<Record<string, unknown>> {
  try {
    return (await req.json()) ?? {};
  } catch {
    return {};
  }
}

// Normaliza o path: remove prefixo da function (/api ou /functions/v1/api).
function segmentos(url: URL): string[] {
  let p = url.pathname;
  p = p.replace(/^\/functions\/v1/, '');
  p = p.replace(/^\/api/, '');
  return p.split('/').filter(Boolean).map(decodeURIComponent);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight();

  const url = new URL(req.url);
  const seg = segmentos(url);
  const m = req.method;

  // Health check público (sem auth) — uptime + confirmar versão deployada.
  if (seg[0] === '_health') return json({ ok: true, versao: '2026-12-27-cetelem-variante' });

  // Rotina semanal do Claude Code na nuvem: autentica com o seu proprio token (X-Rotina-Token).
  if (seg[0] === '_rotina' && seg[1] === 'contexto' && seg.length === 2) {
    try { return await contexto.rotina(req); } catch (e) { console.error(e); return erro('Erro interno', 500); }
  }

  // Gate de autenticação: exige sessão de utilizador Supabase válida.
  if (!(await verificarAuth(req))) return erro('Não autenticado', 401);

  try {
    // ── Categorias ──
    if (seg[0] === 'categorias') {
      if (seg.length === 1 && m === 'GET') return await cats.listar();
      if (seg.length === 1 && m === 'POST') return await cats.criar(await body(req));
      if (seg.length === 2 && m === 'PUT') return await cats.editar(Number(seg[1]), await body(req));
      if (seg.length === 2 && m === 'DELETE') return await cats.apagar(Number(seg[1]));
    }

    // ── Transacções ──
    if (seg[0] === 'transacoes') {
      if (seg.length === 1 && m === 'GET') return await tx.listar(url);
      if (seg.length === 1 && m === 'POST') return await tx.criar(await body(req));
      if (seg[1] === 'exportar' && m === 'GET') return await tx.exportar(url);
      if (seg[1] === 'recategorizar-bulk' && m === 'POST') return await acoes.recategorizarBulk(await body(req));
      if (seg[1] === 'agrupado' && m === 'GET') {
        const por = url.searchParams.get('por') ?? 'comerciante';
        const periodo = url.searchParams.get('periodo');
        const tipo = url.searchParams.get('tipo') ?? 'saida';
        if (por === 'comerciante') return await agr.porComerciante(periodo, tipo, parseInt(url.searchParams.get('limite') ?? '50'));
        if (por === 'dia_semana') return await agr.porDiaSemana(periodo, tipo);
        if (por === 'forma_pagamento') return await agr.porFormaPagamento(periodo, tipo);
        if (por === 'categoria') return await agr.porCategoria(periodo, tipo, parseInt(url.searchParams.get('limite') ?? '30'));
        return erro('Parâmetro `por` deve ser comerciante|dia_semana|forma_pagamento|categoria');
      }
      // Só /<id> numérico (evita colidir com sub-rotas como /agrupado)
      if (/^\d+$/.test(seg[1] ?? '')) {
        if (seg.length === 2 && m === 'GET') return await tx.obter(Number(seg[1]));
        if (seg.length === 2 && m === 'PUT') return await tx.editar(Number(seg[1]), await body(req));
        if (seg.length === 2 && m === 'DELETE') return await tx.apagar(Number(seg[1]));
        if (seg[2] === 'ligacoes' && seg.length === 3 && m === 'GET') return await dev.ligacoes(Number(seg[1]), url);
        if (seg[2] === 'ligacoes' && seg.length === 3 && m === 'POST') return await dev.ligar(Number(seg[1]), await body(req));
        if (seg[2] === 'ligacoes' && seg.length === 4 && m === 'DELETE') return await dev.desligar(Number(seg[1]), Number(seg[3]));
        if (seg[2] === 'dividir' && m === 'PUT') return await dev.dividir(Number(seg[1]), await body(req));
      }
    }

    // ── Acções (categorizar, ajuste, ativo) ──
    if (seg[0] === 'categorizar') {
      if (seg[1] === 'auto' && m === 'POST') return await acoes.categorizarAuto(await body(req));
      if (seg[1] === 'regra' && m === 'POST') return await acoes.categorizarRegra(await body(req));
      if (seg[1] === 'rever' && m === 'GET') return json(await categoriasARever());
    }
    if (seg[0] === 'reconciliacao' && seg[1] === 'ajuste' && m === 'POST') return await acoes.reconciliacaoAjuste(await body(req));
    if (seg[0] === 'ativos' && seg.length === 2 && m === 'PUT') return await acoes.editarAtivo(Number(seg[1]), await body(req));

    // ── Dashboard ──
    if (seg[0] === 'dashboard') {
      if (seg[1] === 'kpis' && m === 'GET') return await dash.kpis(url);
      if (seg[1] === 'saldo-mensal' && m === 'GET') return await dash.saldoMensal(url);
      if (seg[1] === 'gastos-categoria' && m === 'GET') return await dash.gastosCategoria(url);
      if (seg[1] === 'ultimas-transacoes' && m === 'GET') return await dash.ultimasTransacoes(url);
      if (seg[1] === 'insights' && m === 'GET') return await dash.insights();
      if (seg[1] === 'liquidez' && m === 'GET') return await cc.liquidezReal();
      if (seg[1] === 'patrimonio' && m === 'GET') return await pat.patrimonio();
      if (seg[1] === 'patrimonio-mensal' && m === 'GET') return await pat.patrimonioMensal(url);
    }

    // ── Património: balanço da família e configuração da reserva ──
    if (seg[0] === 'patrimonio' && seg[1] === 'balanco' && seg.length === 2 && m === 'GET') return await bal.balanco();
    if (seg[0] === 'patrimonio' && seg[1] === 'credito-revisao' && seg.length === 2 && m === 'GET') return await creditoRevisao();
    if (seg[0] === 'patrimonio' && seg[1] === 'config' && seg.length === 2 && m === 'PUT') return await bal.gravarConfig(await body(req));

    // ── Património: bens próprios (imóveis, veículos, etc.) ──
    if (seg[0] === 'patrimonio' && seg[1] === 'bens') {
      if (seg.length === 2 && m === 'GET') return await bens.listarBens();
      if (seg.length === 2 && m === 'POST') return await bens.criarBem(await body(req));
      if (seg.length === 3 && /^\d+$/.test(seg[2]) && m === 'PUT') return await bens.editarBem(Number(seg[2]), await body(req));
      if (seg.length === 3 && /^\d+$/.test(seg[2]) && m === 'DELETE') return await bens.apagarBem(Number(seg[2]));
    }

    if (seg[0] === 'dados' && seg[1] === 'estado' && seg.length === 2 && m === 'GET') return await estadoDados();

    // ── Pressupostos (parametros com fonte e data) ──
    if (seg[0] === 'parametros') {
      if (seg.length === 1 && m === 'GET') return json({ parametros: await listarParametros() });
      try {
        if (seg.length === 2 && m === 'PUT') return json({ ok: true, parametro: await gravarParametro(seg[1], await body(req)) });
        if (seg.length === 2 && m === 'DELETE') { await reporParametro(seg[1]); return json({ ok: true }); }
      } catch (e) { return erro((e as Error).message, 400); }
    }

    // ── Investimentos ──
    if (seg[0] === 'ativos' && seg.length === 1 && m === 'GET') return await inv.ativos();
    if (seg[0] === 'investimentos') {
      if (seg[1] === 'carteira' && m === 'GET') return await inv.carteira();
      if (seg[1] === 'transacoes' && m === 'GET') return await inv.transacoesInvestimento(url);
      if (seg[1] === 'precos' && m === 'GET') return await inv.precos();
      if (seg[1] === 'evolucao' && m === 'GET') return await inv.evolucao();
      if (seg[1] === 'desempenho' && m === 'GET') return await desempenho();
      if (seg[1] === 'analise' && m === 'GET') return await analise.analiseInvestimentos();
      if (seg[1] === 'observacao' && seg.length === 2 && m === 'GET') return await observacao.listar();
      if (seg[1] === 'radar' && m === 'GET') return await radar();
      if (seg[1] === 'contexto' && seg.length === 2 && m === 'GET') return await contexto.paraApp();
      if (seg[1] === 'fundamentais' && seg.length === 2 && m === 'GET') return await fundamentais(url);
      if (seg[1] === 'comportamento' && seg.length === 2 && m === 'GET') return await comportamento();
      if (seg[1] === 'tecnico' && seg.length === 3 && m === 'GET') return await tecnico(decodeURIComponent(seg[2]), url);
      if (seg[1] === 'niveis' && seg.length === 3 && m === 'PUT') return await gravarAjusteNiveis(decodeURIComponent(seg[2]), await body(req));
      if (seg[1] === 'resultados' && seg.length === 2 && m === 'GET') return await resultados(url);
      if (seg[1] === 'raiox' && seg.length === 2 && m === 'GET') return await raiox();
      if (seg[1] === 'semana' && seg.length === 2 && m === 'GET') return await semana();
      if (seg[1] === 'mapa' && seg.length === 2 && m === 'GET') return await mapa();
      if (seg[1] === 'fecho' && seg.length === 2 && m === 'GET') return await fecho(url);
      if (seg[1] === 'fechos' && seg.length === 2 && m === 'GET') return await fechos();
      if (seg[1] === 'a-analisar' && seg.length === 2 && m === 'GET') return await aAnalisar.listar();
      if (seg[1] === 'a-analisar' && seg.length === 2 && m === 'POST') return await aAnalisar.pedir(await body(req));
      if (seg[1] === 'a-analisar' && seg.length === 3 && m === 'PUT') return await aAnalisar.decidir(seg[2].toUpperCase(), await body(req));
      if (seg[1] === 'avaliacao-compras' && seg.length === 2 && m === 'GET') return await avaliacaoCompras();
      if (seg[1] === 'irs' && seg.length === 2 && m === 'GET') return await irsAno(Number(url.searchParams.get('ano') ?? new Date().getFullYear()));
      if (seg[1] === 'custodia' && seg.length === 2 && m === 'GET') return await custodia.listar();
      if (seg[1] === 'custodia' && seg.length === 3 && m === 'PUT') return await custodia.gravar(seg[2], await body(req));
      if (seg[1] === 'custodia' && seg.length === 3 && m === 'DELETE') return await custodia.apagar(seg[2]);
      if (seg[1] === 'revisao' && seg.length === 2 && m === 'GET') return await listarRevisoes();
      if (seg[1] === 'revisao' && seg.length === 3 && m === 'GET') return await lerRevisao(seg[2]);
      if (seg[1] === 'revisao' && seg.length === 3 && m === 'PUT') return await gravarRevisao(seg[2], await body(req));
      if (seg[1] === 'insiders' && seg.length === 2 && m === 'GET') return await insiders(url);
      if (seg[1] === 'teses' && seg.length === 2 && m === 'GET') return await listarTeses();
      if (seg[1] === 'teses' && seg.length === 3 && m === 'PUT') return await gravarTese(seg[2], await body(req));
      if (seg[1] === 'decisoes' && seg.length === 2 && m === 'GET') return await decisoes.listar();
      if (seg[1] === 'decisoes' && seg.length === 2 && m === 'POST') return await decisoes.criar(await body(req));
      if (seg[1] === 'decisoes' && seg.length === 3 && m === 'PUT') return await decisoes.actualizar(Number(seg[2]), await body(req));
      if (seg[1] === 'observacao' && seg.length === 3 && m === 'PUT') return await observacao.guardar(seg[2], await body(req));
      if (seg[1] === 'observacao' && seg.length === 3 && m === 'DELETE') return await observacao.apagar(seg[2]);
      if (seg[1] === 'saldo' && m === 'POST') return await acoes.saldoCorretora(await body(req));
    }

    // ── Cartões ──
    if (seg[0] === 'cartoes') {
      if (seg[1] === 'facturas' && m === 'GET') return await cc.facturas();
      if (seg[1] === 'pendentes' && m === 'GET') return await cc.cartoesEmUso();
      if (seg[1] === 'pairing' && seg[2] === 'automatico' && m === 'POST') return await pair.pairingAutomatico();
      if (seg[1] === 'pairing' && seg.length === 2 && m === 'POST') return await pair.pairingManual(await body(req));
    }

    if (seg[0] === 'devolucoes' && seg[1] === 'por-receber' && m === 'GET') return await dev.porReceber();

    // ── Transferências entre contas próprias ──
    if (seg[0] === 'transferencias') {
      if (seg[1] === 'pendentes' && m === 'GET') return await trf.pendentes();
      if (seg[1] === 'pairing' && seg[2] === 'automatico' && m === 'POST') return await trf.pairingAutomatico();
      if (seg[1] === 'pairing' && seg.length === 2 && m === 'POST') return await trf.pairingManual(await body(req));
      if (seg[1] === 'rejeitar' && m === 'POST') return await trf.rejeitar(await body(req));
      if (seg[1] === 'terceiros' && seg.length === 2 && m === 'GET') return await trf.terceirosSemMotivo();
      if (seg[1] === 'terceiros' && seg[2] === 'motivo' && m === 'POST') return await trf.motivoTerceiros(await body(req));
    }

    // ── Importação (IA) — inclui aliases dos caminhos antigos do frontend ──
    if (seg[0] === 'importar') {
      const isPreview = (seg[1] === 'ia' && seg.length === 2) || (seg[1] === 'foto' && seg[2] === 'preview') || (seg[1] === 'extrato' && seg.length === 2);
      const isConfirm = (seg[1] === 'ia' && seg[2] === 'confirmar') || (seg[1] === 'foto' && seg[2] === 'confirmar') || (seg[1] === 'confirmar' && seg.length === 2);
      // XTB (investimentos) — verificar antes dos genéricos
      if (seg[1] === 'xtb' && seg[2] === 'confirmar' && m === 'POST') return await imp.confirmarXtbIA(await body(req));
      if (seg[1] === 'xtb' && seg.length === 2 && m === 'POST') return await imp.importarXtbIA(req);
      if (isPreview && m === 'POST') return await imp.importarIA(req);
      if (isConfirm && m === 'POST') return await imp.confirmarIA(await body(req));
    }

    // ── Pesquisa semântica / narrativa ──
    if (seg[0] === 'pesquisa' && seg[1] === 'semantica' && m === 'POST') return await pesquisaSemantica(await body(req));
    if (seg[0] === 'narrativa-mes' && m === 'GET') return await narrativaMes(url);
    if (seg[0] === 'relatorio-mensal' && seg[1] === 'resumo' && m === 'GET') return await analise.resumoMeses();
    if (seg[0] === 'otimizacao' && seg.length === 1 && m === 'GET') return await analise.otimizacao();
    if (seg[0] === 'orcamento-anual' && seg.length === 2 && m === 'GET') return await lerOrcamentoAnual(seg[1]);
    if (seg[0] === 'orcamento-anual' && seg.length === 2 && m === 'PUT') return await gravarOrcamentoAnual(seg[1], await body(req));
    if (seg[0] === 'relatorio-anual' && seg[2] === 'leitura' && seg.length === 3 && m === 'GET') return await leituraAnual(seg[1]);
    if (seg[0] === 'relatorio-anual' && seg.length === 2 && m === 'GET') return await relatorioAnual(seg[1]);
    if (seg[0] === 'relatorio-mensal' && seg.length === 2 && m === 'GET') return await relatorioMensal(seg[1]);

    // ── Notícias (não migrado — stubs para as páginas não falharem) ──
    if (seg[0] === 'noticias' && seg[1] === 'resumo') return json({ resumo: null, aviso: 'Resumo de notícias ainda não migrado.' });
    if (seg[0] === 'noticias') return json({ noticias: [], indices: [], aviso: 'Feed de notícias ainda não migrado.' });
    if (seg[0] === 'indices' && m === 'GET') return json([]);

    // ── Orçamentos ──
    if (seg[0] === 'orcamento') {
      if (seg[1] === 'sugerir' && m === 'GET') return await orc.sugerir(url);
      if (seg.length === 1 && m === 'POST') return await orc.definir(await body(req));
      if (seg.length === 2 && m === 'GET') return await orc.consumoMes(seg[1]);
    }

    // ── Auditoria / eventos ──
    if (seg[0] === 'eventos' && seg.length === 1 && m === 'GET') return await aud.eventos(url);
    if (seg[0] === 'eventos' && seg[1] === 'replay' && m === 'POST') return await aud.replay();
    if (seg[0] === 'saldo' && seg.length === 2 && m === 'GET') return await aud.saldoEmDataEndpoint(seg[1], url);

    // ── Reconciliação / checklist / regras ──
    if (seg[0] === 'reconciliacao') {
      if (seg[1] === 'saude' && m === 'GET') return await ext.saudeGlobal();
      if (seg.length === 2 && m === 'GET') return await ext.reconciliarConta(seg[1]);
    }
    if (seg[0] === 'checklist-importacoes' && m === 'GET') return await ext.checklistImportacoes(url);
    if (seg[0] === 'checklist' && seg[1] === 'extratos-em-falta' && m === 'GET') return await ext.extratosEmFalta();
    if (seg[0] === 'extractos' && seg[1] === 'cobertura' && m === 'GET') return await ext.coberturaExtractos(url);
    if (seg[0] === 'checklist' && seg[1] === 'sem-movimentos' && seg.length === 4 && (m === 'POST' || m === 'DELETE')) return await ext.marcarSemMovimentos(seg[2], seg[3], m === 'POST');
    if (seg[0] === 'regras-categoria' && m === 'GET') return await ext.regrasCategoria();
    if (seg[0] === 'importacoes' && seg.length === 1 && m === 'GET') return await ext.importacoesList();
    if (seg[0] === 'importacoes' && seg.length === 3 && seg[2] === 'ficheiro' && m === 'GET') return await ext.ficheiroImportacao(Number(seg[1]));
    if (seg[0] === 'importacoes' && seg.length === 2 && m === 'DELETE') return await ext.apagarImportacao(Number(seg[1]));

    // ── Workolic Recomendações ──
    if (seg[0] === 'workolic') {
      if (seg.length === 1 && m === 'GET') return await wk.listarWorkolic();
      if (seg.length === 2 && seg[1] === 'importar' && m === 'POST') return await wk.importarWorkolic(req);
      if (seg.length === 3 && seg[2] === 'ficheiro' && m === 'GET') return await wk.ficheiroWorkolic(Number(seg[1]));
      if (seg.length === 2 && /^\d+$/.test(seg[1]) && m === 'PUT') return await wk.renomearWorkolic(Number(seg[1]), await body(req));
      if (seg.length === 2 && /^\d+$/.test(seg[1]) && m === 'DELETE') return await wk.apagarWorkolic(Number(seg[1]));
    }

    // ── Casa: inventário, receitas, refeições, compras ──
    if (seg[0] === 'casa') {
      if (seg[1] === 'inventario') {
        if (seg.length === 2 && m === 'GET') return await casa.inventarioListar();
        if (seg.length === 2 && m === 'POST') return await casa.inventarioCriar(await body(req));
        if (seg.length === 3 && m === 'PUT') return await casa.inventarioEditar(Number(seg[2]), await body(req));
        if (seg.length === 3 && m === 'DELETE') return await casa.inventarioApagar(Number(seg[2]));
      }
      if (seg[1] === 'preferencias') {
        if (seg.length === 2 && m === 'GET') return await casaPlano.preferenciasLer();
        if (seg.length === 2 && m === 'PUT') return await casaPlano.preferenciasGravar(await body(req));
      }
      if (seg[1] === 'precos' && seg[2] === 'resolver' && m === 'POST') return await casaPlano.precosResolver(url);
      if (seg[1] === 'custos' && m === 'GET') return await casaPlano.custosMes(url);
      if (seg[1] === 'receitas' && seg.length === 4 && seg[3] === 'ficha' && m === 'GET') return await casaPlano.receitaFicha(Number(seg[2]));
      if (seg[1] === 'receitas' && seg.length === 4 && seg[3] === 'completar' && m === 'POST') return await casaPlano.receitaCompletar(Number(seg[2]));
      if (seg[1] === 'receitas') {
        if (seg.length === 2 && m === 'GET') return await casa.receitasListar();
        if (seg.length === 2 && m === 'POST') return await casa.receitasCriar(await body(req));
        if (seg.length === 3 && m === 'PUT') return await casa.receitasEditar(Number(seg[2]), await body(req));
        if (seg.length === 3 && m === 'DELETE') return await casa.receitasApagar(Number(seg[2]));
      }
      if (seg[1] === 'refeicoes') {
        if (seg.length === 3 && seg[2] === 'gerar-ia' && m === 'POST') return await casa.refeicoesGerarIA(url);
        if (seg.length === 2 && m === 'GET') return await casa.refeicoesListar(url);
        if (seg.length === 2 && m === 'POST') return await casa.refeicoesCriar(await body(req));
        if (seg.length === 3 && m === 'PUT') return await casa.refeicoesEditar(Number(seg[2]), await body(req));
        if (seg.length === 3 && m === 'DELETE') return await casa.refeicoesApagar(Number(seg[2]));
      }
      if (seg[1] === 'compras') {
        if (seg.length === 3 && seg[2] === 'recalcular' && m === 'POST') return await casa.comprasRecalcular(url);
        if (seg.length === 3 && seg[2] === 'limpar-comprados' && m === 'POST') return await casa.comprasLimparComprados();
        if (seg.length === 2 && m === 'GET') return await casa.comprasListar();
        if (seg.length === 2 && m === 'POST') return await casa.comprasCriar(await body(req));
        if (seg.length === 3 && m === 'PUT') return await casa.comprasEditar(Number(seg[2]), await body(req));
        if (seg.length === 3 && m === 'DELETE') return await casa.comprasApagar(Number(seg[2]));
      }
    }

    // ── Coach IA ──
    if (seg[0] === 'coach' && m === 'GET') {
      return await gerarCoach(url.searchParams.get('mes'));
    }

    // ── Finanças (Maslow, savings rate, anomalias) ──
    if (seg[0] === 'savings-rate' && m === 'GET') return await fin.savingsRate(url);
    if (seg[0] === 'maslow' && m === 'GET') return await fin.maslow(url);
    if (seg[0] === 'anomalias' && m === 'GET') return await fin.anomalias(url);

    // ── Forecast / recorrências / subscrições / latte ──
    if (seg[0] === 'forecast' && seg[1] === 'mes-actual' && m === 'GET') return await fc.forecastMes();
    if (seg[0] === 'calendario-debitos' && m === 'GET') return await fc.calendario(url);
    if (seg[0] === 'recorrencias' && m === 'GET') return await fc.recorrencias();
    if (seg[0] === 'subscricoes' && m === 'GET') return await fc.subscricoes();
    if (seg[0] === 'latte-factor' && m === 'GET') return await fc.latteFactor(url);

    // ── Drilldown de categoria ──
    if (seg[0] === 'categoria' && seg[2] === 'drilldown' && m === 'GET') {
      return await agr.categoriaDrilldown(Number(seg[1]), url.searchParams.get('periodo'));
    }
    // ── Resumo enriquecido de categorias do mês ──
    if (seg[0] === 'categorias' && seg[1] === 'resumo-mes' && seg.length === 3 && m === 'GET') {
      return await fin.resumoMes(seg[2]);
    }

    // ── Net Worth ──
    if (seg[0] === 'networth') {
      if (seg.length === 1 && m === 'GET') return await nw.networthActual();
      if (seg.length === 1 && m === 'POST') return await nw.networthUpsert(await body(req));
      if (seg[1] === 'serie' && m === 'GET') return await nw.networthSerie();
      if (seg.length === 2 && m === 'GET') return await nw.networthMes(seg[1]);
      if (seg.length === 3 && m === 'DELETE') return await nw.networthApagar(seg[1], seg[2]);
    }

    // ── Objetivos ──
    if (seg[0] === 'objetivos' && seg[1] === 'plano' && seg.length === 2 && m === 'GET') return await planoObjectivo();
    if (seg[0] === 'objetivos') {
      if (seg.length === 1 && m === 'GET') return await nw.objetivosTodos();
      if (seg.length === 2 && m === 'GET') return json(await nw.objetivoGet(seg[1]));
      if (seg.length === 2 && m === 'PUT') return await nw.objetivoSet(seg[1], await body(req));
    }

    // ── Fundo de emergencia / FIRE ──
    if (seg[0] === 'fundo-emergencia' && m === 'GET') return await nw.fundoEmergencia();
    if (seg[0] === 'fire') {
      if (seg.length === 1 && m === 'GET') return await nw.fire();
      if (seg[1] === 'monte-carlo' && m === 'POST') return await nw.monteCarlo(await body(req));
    }

    return erro('Endpoint não encontrado (ou ainda não migrado para Edge Functions)', 404);
  } catch (e) {
    console.error('Erro na Edge Function:', e);
    // A causa vai na resposta: os logs da Edge Function nao estao a mao de quem ve o toast.
    return erro(`Erro interno do servidor: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300), 500);
  }
});
