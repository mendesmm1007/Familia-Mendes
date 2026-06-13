// Backend REST unico em Edge Function — espelha o url_prefix='/api' do Flask.
// Router por (metodo, path). Cada lote de endpoints vive em ./routes/*.
import { preflight } from '../_shared/cors.ts';
import { json, erro } from '../_shared/http.ts';
import * as cats from './routes/categorias.ts';
import * as dash from './routes/dashboard.ts';
import * as nw from './routes/networth_fire.ts';
import * as fin from './routes/financas.ts';
import * as fc from './routes/forecast.ts';
import * as agr from './routes/agrupamentos.ts';
import { gerarCoach } from './routes/coach.ts';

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

  try {
    // ── Categorias ──
    if (seg[0] === 'categorias') {
      if (seg.length === 1 && m === 'GET') return await cats.listar();
      if (seg.length === 1 && m === 'POST') return await cats.criar(await body(req));
      if (seg.length === 2 && m === 'PUT') return await cats.editar(Number(seg[1]), await body(req));
      if (seg.length === 2 && m === 'DELETE') return await cats.apagar(Number(seg[1]));
    }

    // ── Dashboard ──
    if (seg[0] === 'dashboard') {
      if (seg[1] === 'kpis' && m === 'GET') return await dash.kpis(url);
      if (seg[1] === 'saldo-mensal' && m === 'GET') return await dash.saldoMensal(url);
      if (seg[1] === 'gastos-categoria' && m === 'GET') return await dash.gastosCategoria(url);
      if (seg[1] === 'ultimas-transacoes' && m === 'GET') return await dash.ultimasTransacoes(url);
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

    // ── Agrupamentos (vistas power-user) ──
    if (seg[0] === 'transacoes' && seg[1] === 'agrupado' && m === 'GET') {
      const por = url.searchParams.get('por') ?? 'comerciante';
      const periodo = url.searchParams.get('periodo');
      const tipo = url.searchParams.get('tipo') ?? 'saida';
      if (por === 'comerciante') return await agr.porComerciante(periodo, tipo, parseInt(url.searchParams.get('limite') ?? '50'));
      if (por === 'dia_semana') return await agr.porDiaSemana(periodo, tipo);
      if (por === 'forma_pagamento') return await agr.porFormaPagamento(periodo, tipo);
      return erro('Parâmetro `por` deve ser comerciante|dia_semana|forma_pagamento');
    }
    if (seg[0] === 'categoria' && seg[2] === 'drilldown' && m === 'GET') {
      return await agr.categoriaDrilldown(Number(seg[1]), url.searchParams.get('periodo'));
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
    return erro('Erro interno do servidor', 500);
  }
});
