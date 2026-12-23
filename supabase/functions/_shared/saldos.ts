// Saldos actuais das contas, com o dinheiro que ja saiu de uma conta mas ainda nao consta no extracto do destino:
// transferencias a caminho somam na conta de destino e pagamentos de cartao posteriores ao extracto descontam na divida.
// Fonte unica para o Patrimonio, a liquidez, a evolucao e a analise. As verificacoes de extractos usam o saldo original.
import { sql } from './db.ts';
import { hojeISO } from './http.ts';

const DESTINOS: { padrao: RegExp; conta: string }[] = [
  { padrao: /PT50028600000081824251154/, conta: 'trade_republic' },
  { padrao: /PT50001800035847026102024/, conta: 'santander' },
  { padrao: /961591846/, conta: 'cetelem' },
  { padrao: /PAG\.CTA\.CART/, conta: 'credito_santander' },
];
const DIAS_TRANSITO = 7;

export interface ContaBase { conta: string; tipo: string; descritivo: string | null; saldo_centimos: number; data: string | null }
export interface Saida { conta: string; data: string; valor: number; descricao: string }
export interface Chegada { conta: string; data: string; valor: number; descricao: string }
export interface SaldoActual extends ContaBase {
  saldo_extracto_centimos: number; atrasado: boolean; entrou_depois_centimos: number;
  chegadas: Chegada[]; // movimentos ja incluidos em saldo_centimos que ainda nao estao em transacoes
}

// Com o extracto do destino atrasado nao se soma o que entrou: tambem houve despesas que a app ainda nao conhece.
export function ajustarSaldos(contas: ContaBase[], saidas: Saida[], hoje: string): SaldoActual[] {
  return contas.map((c) => {
    const dias = c.data ? Math.round((Date.parse(hoje) - Date.parse(c.data)) / 86400000) : Infinity;
    const cartao = c.tipo === 'credit', atrasado = !cartao && dias > DIAS_TRANSITO;
    let falta = cartao ? Math.max(0, -c.saldo_centimos) : Infinity;
    const todas: Chegada[] = [];
    for (const m of saidas) {
      if (!c.data || m.data <= c.data || m.conta === c.conta || DESTINOS.find((d) => d.padrao.test(m.descricao))?.conta !== c.conta) continue;
      const valor = Math.min(-m.valor, falta);
      if (valor <= 0) continue;
      falta -= valor;
      todas.push({ conta: c.conta, data: m.data, valor, descricao: m.descricao });
    }
    const soma = todas.reduce((s, m) => s + m.valor, 0);
    return {
      ...c, saldo_extracto_centimos: c.saldo_centimos, saldo_centimos: c.saldo_centimos + (atrasado ? 0 : soma),
      atrasado, entrou_depois_centimos: atrasado ? soma : 0, chegadas: atrasado ? [] : todas,
    };
  });
}

export async function saldosActuais(): Promise<SaldoActual[]> {
  const [contas, saidas] = await Promise.all([
    sql<ContaBase[]>`SELECT conta, tipo, descritivo, saldo_centimos, to_char(data_extrato, 'YYYY-MM-DD') AS data FROM saldos_conta`,
    sql<Saida[]>`
      SELECT t.conta, to_char(t.data, 'YYYY-MM-DD') AS data, t.valor::int AS valor, t.descricao
      FROM transacoes t JOIN saldos_conta s ON s.conta = t.conta
      WHERE s.tipo <> 'credit' AND t.valor < 0 AND t.transferencia_par_id IS NULL AND t.data >= CURRENT_DATE - 60 ORDER BY t.data, t.id`,
  ]);
  return ajustarSaldos(contas, saidas, hojeISO());
}
