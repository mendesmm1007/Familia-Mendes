// Cartões de crédito + Liquidez Real — porto de cartoes.py (leituras).
import { sql } from '../../_shared/db.ts';
import { json } from '../../_shared/http.ts';
import { centimosToEur } from '../../_shared/money.ts';

const CONTAS_CARTAO = ['credito_santander', 'bankinter_cc', 'cetelem'];

interface FactRow {
  id: number; cartao: string; data_fecho: Date; data_debito: Date | null;
  valor_centimos: number; valor_pago_centimos: number; estado: string;
  transacao_pagamento_id: number | null;
}
interface ContaRow { conta: string; saldo_centimos: number; tipo: string; descritivo: string | null; data_extrato: Date | null }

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

export async function cartoesEmUso(): Promise<Response> {
  // deno-lint-ignore no-explicit-any
  const resultado: Record<string, any> = {};
  for (const cartao of CONTAS_CARTAO) {
    const [sc] = await sql<ContaRow[]>`SELECT * FROM saldos_conta WHERE conta = ${cartao} LIMIT 1`;
    const fs = await sql<FactRow[]>`SELECT * FROM facturas_cartao WHERE cartao = ${cartao} ORDER BY data_fecho DESC`;
    const pendentes = fs.filter((f) => f.estado === 'fechada').map(factDict);
    const pagas = fs.filter((f) => f.estado === 'paga').map(factDict);
    let utilizacaoAberta = 0;
    if (sc && sc.saldo_centimos < 0) {
      const utilizacaoTotal = -sc.saldo_centimos;
      const jaFacturado = fs.filter((f) => f.estado === 'fechada').reduce((s, f) => s + f.valor_centimos, 0);
      utilizacaoAberta = Math.max(0, utilizacaoTotal - jaFacturado);
    }
    resultado[cartao] = {
      cartao,
      descritivo: sc?.descritivo ?? cartao,
      utilizacao_aberta: centimosToEur(utilizacaoAberta),
      facturas_pendentes: pendentes,
      facturas_pagas_recentes: pagas.slice(0, 3),
      total_pendente: centimosToEur(pendentes.reduce((s, f) => s + f.valor_centimos, 0)),
      snapshot_saldo: sc ? centimosToEur(sc.saldo_centimos) : null,
      snapshot_data: sc?.data_extrato ? new Date(sc.data_extrato).toISOString().slice(0, 10) : null,
    };
  }
  return json(resultado);
}

export async function liquidezReal(): Promise<Response> {
  let activos = 0;
  // deno-lint-ignore no-explicit-any
  const detalhe: any = { asset: {}, cc_aberta: {}, cc_pendente: {}, corretora: 0 };

  const assets = await sql<ContaRow[]>`SELECT * FROM saldos_conta WHERE tipo = 'asset'`;
  for (const sc of assets) {
    activos += sc.saldo_centimos;
    detalhe.asset[sc.conta] = { nome: sc.descritivo ?? sc.conta, saldo: centimosToEur(sc.saldo_centimos) };
  }

  const corrs = await sql<{ saldo: number }[]>`SELECT saldo FROM saldos_corretora WHERE moeda = 'EUR'`;
  for (const s of corrs) {
    const cents = Math.round(s.saldo * 100);
    activos += cents;
    detalhe.corretora += centimosToEur(cents);
  }

  let facturasPendentes = 0;
  const fechadas = await sql<FactRow[]>`SELECT * FROM facturas_cartao WHERE estado = 'fechada'`;
  for (const f of fechadas) {
    facturasPendentes += f.valor_centimos;
    detalhe.cc_pendente[String(f.id)] = {
      cartao: f.cartao,
      data_fecho: new Date(f.data_fecho).toISOString().slice(0, 10),
      data_debito: f.data_debito ? new Date(f.data_debito).toISOString().slice(0, 10) : null,
      valor: centimosToEur(f.valor_centimos),
    };
  }

  let ccAberta = 0;
  const credits = await sql<ContaRow[]>`SELECT * FROM saldos_conta WHERE tipo = 'credit'`;
  for (const sc of credits) {
    if (sc.saldo_centimos >= 0) continue;
    const [ult] = await sql<FactRow[]>`SELECT * FROM facturas_cartao WHERE cartao = ${sc.conta} ORDER BY data_fecho DESC LIMIT 1`;
    const dataExt = sc.data_extrato ? new Date(sc.data_extrato).toISOString().slice(0, 10) : null;
    if (ult && dataExt && new Date(ult.data_fecho).toISOString().slice(0, 10) >= dataExt) continue;
    const utilizacao = -sc.saldo_centimos;
    const jaFacturado = fechadas.filter((f) => f.cartao === sc.conta).reduce((s, f) => s + f.valor_centimos, 0);
    const liq = Math.max(0, utilizacao - jaFacturado);
    if (liq > 0) {
      ccAberta += liq;
      detalhe.cc_aberta[sc.conta] = {
        nome: sc.descritivo ?? sc.conta,
        utilizacao_aberta: centimosToEur(liq),
        snapshot_data: dataExt,
      };
    }
  }

  const liquidez = activos - facturasPendentes - ccAberta;
  return json({
    liquidez_real: centimosToEur(liquidez),
    liquidez_centimos: liquidez,
    activos: centimosToEur(activos),
    facturas_pendentes: centimosToEur(facturasPendentes),
    cartao_aberto: centimosToEur(ccAberta),
    detalhe,
  });
}
