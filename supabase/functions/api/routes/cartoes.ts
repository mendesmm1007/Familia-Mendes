// Cartões de crédito + Liquidez Real — porto de cartoes.py (leituras).
import { sql } from '../../_shared/db.ts';
import { caixaPlanoXtb } from '../../_shared/xtb_plano.ts';
import { json } from '../../_shared/http.ts';
import { centimosToEur } from '../../_shared/money.ts';
import { saldosActuais } from '../../_shared/saldos.ts';
import { liquidezPropria } from '../../_shared/liquidez.ts';
import { cartaoDoPagamento } from './pairing.ts';
import { valorCarteira } from './patrimonio.ts';

const CONTAS_CARTAO = ['credito_santander', 'bankinter_cc', 'cetelem'];

interface FactRow {
  id: number; cartao: string; data_fecho: Date; data_debito: Date | null;
  valor_centimos: number; valor_pago_centimos: number; estado: string;
  transacao_pagamento_id: number | null;
}

function factDict(f: FactRow) {
  return {
    id: f.id, cartao: f.cartao,
    data_fecho: new Date(f.data_fecho).toISOString().slice(0, 10),
    data_debito: f.data_debito ? new Date(f.data_debito).toISOString().slice(0, 10) : null,
    valor: centimosToEur(f.valor_centimos), valor_centimos: f.valor_centimos,
    estado: f.estado, transacao_pagamento_id: f.transacao_pagamento_id,
  };
}

export async function facturas(): Promise<Response> {
  const fs = await sql<FactRow[]>`SELECT * FROM facturas_cartao ORDER BY data_fecho DESC`;
  return json(fs.map(factDict));
}

// A divida actual do cartao distribuida pelas facturas por pagar, da mais recente para a mais antiga: o saldo de cada
// extracto ja traz o que ficou das facturas anteriores, por isso soma-las todas contaria a mesma divida duas vezes.
function dividaPorFactura(dividaC: number, facts: FactRow[]) {
  let resto = Math.max(0, dividaC);
  const pendentes: { f: FactRow; valor: number }[] = [];
  for (const f of facts.filter((x) => x.estado === 'fechada').sort((a, b) => Number(new Date(b.data_fecho)) - Number(new Date(a.data_fecho)))) {
    const valor = Math.min(resto, f.valor_centimos);
    if (valor <= 0) break;
    resto -= valor;
    pendentes.push({ f, valor });
  }
  return { pendentes, aberta: resto };
}

export async function cartoesEmUso(): Promise<Response> {
  // deno-lint-ignore no-explicit-any
  const resultado: Record<string, any> = {};
  const saldos = await saldosActuais();
  // cartoes independentes: em paralelo
  await Promise.all(CONTAS_CARTAO.map(async (cartao) => {
    const sc = saldos.find((s) => s.conta === cartao);
    const fs = await sql<FactRow[]>`SELECT * FROM facturas_cartao WHERE cartao = ${cartao} ORDER BY data_fecho DESC`;
    const d = dividaPorFactura(-(sc?.saldo_centimos ?? 0), fs);
    const pendentes = d.pendentes.map((x) => ({ ...factDict(x.f), valor_factura: centimosToEur(x.f.valor_centimos), valor: centimosToEur(x.valor), valor_centimos: x.valor }));
    const pagas = fs.filter((f) => f.estado === 'paga').map(factDict);
    // Ultima factura e os pagamentos que a liquidaram (lado da conta a ordem quando ha par).
    const ult = fs[0];
    let ultimaFactura = null;
    if (ult) {
      const pags = await sql<{ data: string; valor: number; conta: string; descricao: string }[]>`
        SELECT to_char(COALESCE(b.data, t.data), 'YYYY-MM-DD') AS data, ABS(t.valor)::int AS valor,
               COALESCE(b.conta, t.conta) AS conta, COALESCE(b.descricao, t.descricao) AS descricao
        FROM transacoes t LEFT JOIN transacoes b ON b.id = t.transferencia_par_id AND b.conta <> t.conta
        WHERE t.factura_cartao_id = ${ult.id} AND (t.conta <> ${cartao} AND t.valor < 0 OR t.conta = ${cartao} AND t.valor > 0)
        ORDER BY 1`;
      ultimaFactura = {
        ...factDict(ult), valor_pago: centimosToEur(ult.valor_pago_centimos),
        pagamentos: pags.map((p) => ({ data: p.data, valor: centimosToEur(p.valor), conta: p.conta })),
      };
    }
    // Cetelem: o debito directo da mensalidade e apresentado e devolvido; a divida e
    // paga por referencia Multibanco. Mostra a ultima devolucao para nao surpreender.
    const [dev] = cartao === 'cetelem' ? await sql<{ data: string }[]>`
      SELECT to_char(MAX(data), 'YYYY-MM-DD') AS data FROM transacoes WHERE conta = 'cetelem' AND descricao ILIKE 'DEVOLUCAO MENSALIDADE%'` : [];
    // Ultimo pagamento feito a partir de uma conta a ordem (o cartao Bankinter nao tem facturas).
    const saidas = await sql<{ data: string; valor: number; conta: string; descricao: string }[]>`
      SELECT to_char(data, 'YYYY-MM-DD') AS data, -valor::int AS valor, conta, descricao FROM transacoes
      WHERE conta IN ('santander', 'bankinter') AND valor < 0 AND data > CURRENT_DATE - 400 ORDER BY data DESC, id DESC`;
    const up = saidas.find((t) => cartaoDoPagamento(t.descricao) === cartao);
    resultado[cartao] = {
      cartao,
      descritivo: sc?.descritivo ?? cartao,
      ultima_factura: ultimaFactura,
      ultimo_pagamento: up ? { data: up.data, valor: centimosToEur(up.valor), conta: up.conta } : null,
      debito_directo_devolvido_em: dev?.data ?? null,
      utilizacao_aberta: centimosToEur(d.aberta),
      facturas_pendentes: pendentes,
      facturas_pagas_recentes: pagas.slice(0, 3),
      total_pendente: centimosToEur(pendentes.reduce((s, f) => s + f.valor_centimos, 0)),
      snapshot_saldo: sc ? centimosToEur(sc.saldo_extracto_centimos) : null,
      snapshot_data: sc?.data ?? null,
    };
  }));
  // ordem fixa dos cartoes no painel
  return json(Object.fromEntries(CONTAS_CARTAO.filter((c) => resultado[c]).map((c) => [c, resultado[c]])));
}

export async function liquidezReal(): Promise<Response> {
  let activos = 0;
  // deno-lint-ignore no-explicit-any
  const detalhe: any = { asset: {}, cc_aberta: {}, cc_pendente: {}, corretora: 0 };

  const saldos = await saldosActuais();
  const assets = saldos.filter((s) => s.tipo === 'asset');
  for (const sc of assets) {
    activos += sc.saldo_centimos;
    detalhe.asset[sc.conta] = { nome: sc.descritivo ?? sc.conta, saldo: centimosToEur(sc.saldo_centimos) };
  }

  const corrs = await sql<{ saldo: number }[]>`SELECT saldo FROM saldos_corretora WHERE moeda = 'EUR'`;
  const centsCorr = corrs.reduce((s, c) => s + Math.round(c.saldo * 100), 0) - Math.round(await caixaPlanoXtb() * 100);
  activos += centsCorr;
  detalhe.corretora += centimosToEur(centsCorr);

  let facturasPendentes = 0, ccAberta = 0;
  const fechadas = await sql<FactRow[]>`SELECT * FROM facturas_cartao WHERE estado = 'fechada'`;
  for (const sc of saldos.filter((s) => s.tipo === 'credit' && s.saldo_centimos < 0)) {
    const d = dividaPorFactura(-sc.saldo_centimos, fechadas.filter((f) => f.cartao === sc.conta));
    for (const { f, valor } of d.pendentes) {
      facturasPendentes += valor;
      const fd = factDict(f);
      detalhe.cc_pendente[String(f.id)] = { cartao: f.cartao, data_fecho: fd.data_fecho, data_debito: fd.data_debito, valor: centimosToEur(valor) };
    }
    if (d.aberta > 0) {
      ccAberta += d.aberta;
      detalhe.cc_aberta[sc.conta] = { nome: sc.descritivo ?? sc.conta, utilizacao_aberta: centimosToEur(d.aberta), snapshot_data: sc.data };
    }
  }

  const liquidez = activos - facturasPendentes - ccAberta;
  // Mesmas regras do Patrimonio: chao de emergencia no BPI/Trade Republic e proprio; o resto dessas contas e a XTB sao reserva.
  const [lp, carteira] = await Promise.all([liquidezPropria(), valorCarteira()]);
  return json({
    xtb_carteira: Math.round(carteira * 100) / 100,
    reserva: { total: lp.reserva, banco: lp.reservaBanco, bolsa: lp.reservaBolsa, chao: lp.chao },
    liquidez_real: centimosToEur(liquidez),
    liquidez_centimos: liquidez,
    activos: centimosToEur(activos),
    facturas_pendentes: centimosToEur(facturasPendentes),
    cartao_aberto: centimosToEur(ccAberta),
    detalhe,
  });
}
