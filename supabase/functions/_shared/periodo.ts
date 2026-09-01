// Mês financeiro: ciclo do ordenado (dia 21, ou último dia útil anterior) em vez de mês civil.
// Espelha app/services/periodo.py — manter as duas implementações em sincronia.
//
// Regra: mesFinanceiro(M) = [diaPagamento(M-1), diaPagamento(M)) — um ciclo que começa
// no pagamento ajustado de um mês civil e acaba no dia anterior ao pagamento ajustado
// do mês civil seguinte é rotulado pelo mês onde cai a maioria dos dias (o mês do
// pagamento que o fecha).

const FERIADOS_FIXOS_MD: [number, number][] = [
  [1, 1],   // Ano Novo
  [4, 25],  // Dia da Liberdade
  [5, 1],   // Dia do Trabalhador
  [6, 10],  // Dia de Portugal
  [8, 15],  // Assunção de Nossa Senhora
  [10, 5],  // Implantação da República
  [11, 1],  // Todos os Santos
  [12, 1],  // Restauração da Independência
  [12, 8],  // Imaculada Conceição
  [12, 25], // Natal
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function iso(ano: number, mes: number, dia: number): string {
  return `${ano}-${pad2(mes)}-${pad2(dia)}`;
}

function dt(isoStr: string): number {
  return new Date(isoStr + 'T00:00:00Z').getTime();
}

function addDias(isoStr: string, n: number): string {
  return new Date(dt(isoStr) + n * 86400000).toISOString().slice(0, 10);
}

function diaSemanaUTC(isoStr: string): number {
  return new Date(isoStr + 'T00:00:00Z').getUTCDay(); // 0=domingo .. 6=sábado
}

// Domingo de Páscoa via algoritmo de Gauss/Meeus (Anonymous Gregorian algorithm).
function pascoa(ano: number): string {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(ano, mes, dia);
}

export function feriadosPt(ano: number): Set<string> {
  const fixos = FERIADOS_FIXOS_MD.map(([mes, dia]) => iso(ano, mes, dia));
  const p = pascoa(ano);
  const moveis = [addDias(p, -2), addDias(p, 60)]; // Sexta-feira Santa, Corpo de Deus
  return new Set([...fixos, ...moveis]);
}

export function ehDiaUtil(isoStr: string): boolean {
  const dow = diaSemanaUTC(isoStr);
  if (dow === 0 || dow === 6) return false;
  const ano = Number(isoStr.slice(0, 4));
  return !feriadosPt(ano).has(isoStr);
}

export function ultimoDiaUtilAte(isoStr: string): string {
  let d = isoStr;
  while (!ehDiaUtil(d)) d = addDias(d, -1);
  return d;
}

export function diaPagamento(ano: number, mes: number): string {
  return ultimoDiaUtilAte(iso(ano, mes, 21));
}

// Bounds [inicio, fim) do mês financeiro 'YYYY-MM'.
export function mesFinanceiroBounds(anoMes: string): [string, string] {
  const [ano, mes] = anoMes.split('-').map(Number);
  const [anoAnt, mesAnt] = mes === 1 ? [ano - 1, 12] : [ano, mes - 1];
  return [diaPagamento(anoAnt, mesAnt), diaPagamento(ano, mes)];
}

// Dado um dia ISO, devolve o 'YYYY-MM' do ciclo (mês financeiro) a que pertence.
export function mesFinanceiroRotulo(isoStr: string): string {
  const ano = Number(isoStr.slice(0, 4));
  const mes = Number(isoStr.slice(5, 7));
  const pagamento = diaPagamento(ano, mes);
  if (dt(isoStr) < dt(pagamento)) {
    return `${ano}-${pad2(mes)}`;
  }
  const [anoSeg, mesSeg] = mes === 12 ? [ano + 1, 1] : [ano, mes + 1];
  return `${anoSeg}-${pad2(mesSeg)}`;
}

export function mesFinanceiroAnterior(anoMes: string): string {
  const [ano, mes] = anoMes.split('-').map(Number);
  if (mes === 1) return `${ano - 1}-12`;
  return `${ano}-${pad2(mes - 1)}`;
}

export function mesFinanceiroSeguinte(anoMes: string): string {
  const [ano, mes] = anoMes.split('-').map(Number);
  if (mes === 12) return `${ano + 1}-01`;
  return `${ano}-${pad2(mes + 1)}`;
}

const NOMES_MESES_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

// Ex: '2026-04' -> 'Abril (21 Mar - 20 Abr)'.
export function labelMesFinanceiroPt(anoMes: string): string {
  const [, mes] = anoMes.split('-').map(Number);
  const [inicio, fim] = mesFinanceiroBounds(anoMes);
  const fimIncl = addDias(fim, -1);
  const nomeMes = NOMES_MESES_PT[mes - 1];
  const diaMesAbrev = (d: string) => `${d.slice(8, 10)} ${NOMES_MESES_PT[Number(d.slice(5, 7)) - 1].slice(0, 3)}`;
  return `${nomeMes} (${diaMesAbrev(inicio)} - ${diaMesAbrev(fimIncl)})`;
}
