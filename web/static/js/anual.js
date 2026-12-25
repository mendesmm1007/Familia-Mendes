// Relatorio anual: calculos partilhados pelo separador Anual (Financas) e pela Revisao anual.
// d = resposta de /api/relatorio-anual/<ano>: 24 meses (ano anterior + ano), indices 0-11 e 12-23.
const ANUAL_MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function anualResumo(d) {
  const soma = (a, ix) => ix.reduce((s, i) => s + (a[i] || 0), 0);
  const ixDe = (off) => [...Array(12).keys()].map(k => k + off)
    .filter(i => d.movimentos[i] >= 20 && d.meses[i] <= d.mes_actual);
  const bloco = (ix) => {
    const rend = soma(d.rendimento, ix), desp = soma(d.despesa, ix), poup = rend - desp;
    const nComp = ix.filter(i => d.meses[i] < d.mes_actual).length;
    return {
      ix, n: ix.length, completos: nComp, rend, desp, poup,
      taxa: rend ? poup / rend * 100 : null,
      invest: soma(d.destino.investido, ix), reserva: soma(d.destino.reserva, ix),
      extra: soma(d.extraordinarias, ix), capE: soma(d.capital.entradas, ix), capS: soma(d.capital.saidas, ix),
      despMedia: ix.length ? desp / ix.length : 0, rendMedia: ix.length ? rend / ix.length : 0,
    };
  };
  const ano = bloco(ixDe(12)), ant = bloco(ixDe(0));
  // Comparacao justa: so os mesmos meses do calendario com dados nos dois anos.
  const comuns = ano.ix.filter(i => ant.ix.includes(i - 12));
  const anoC = bloco(comuns), antC = bloco(comuns.map(i => i - 12));
  const cats = d.categorias.map(c => ({
    nome: c.nome, cor: c.cor, bloco: c.bloco, fixa: c.fixa,
    ano: soma(c.valores, ano.ix), anoC: soma(c.valores, comuns), antC: soma(c.valores, comuns.map(i => i - 12)),
  })).filter(c => Math.abs(c.ano) >= 0.5).sort((a, b) => b.ano - a.ano);
  const antigo = ano.ix.some(i => d.meses[i] < d.media_desde);
  return {ano, ant, anoC, antC, comuns: comuns.map(i => ANUAL_MESES[i - 12]), cats, antigo, parcial: ano.n < 12 || ano.ix.some(i => d.meses[i] === d.mes_actual)};
}

const anualData = (iso) => iso.split('-').reverse().join('/');
const anualInicio = (d) => d.inicio_ano ? 'O ano começa a ' + anualData(d.inicio_ano) + ' (sem extractos do mês anterior).' : '';
const anualEur = (v) => Math.round(v || 0).toLocaleString('pt-PT') + ' €';
const anualPct = (v) => v == null || !isFinite(v) ? '—' : v.toLocaleString('pt-PT', {maximumFractionDigits: 1}) + '%';
const anualVar = (a, b) => b ? (a - b) / Math.abs(b) * 100 : null;

// Resumo compacto (Revisao anual): linhas an-row.
function anualResumoHtml(d) {
  const R = anualResumo(d), A = R.ano, row = (k, v, cls) => '<div class="an-row"><span>' + k + '</span><b' + (cls ? ' class="' + cls + '"' : '') + '>' + v + '</b></div>';
  if (!A.n) return '<div class="q">Sem movimentos importados para ' + d.ano + '.</div>';
  const vd = anualVar(R.anoC.desp, R.antC.desp);
  return (d.inicio_ano ? '<div class="q">' + anualInicio(d) + '</div>' : '') + row('Meses com dados', A.n + ' de ' + d.meses_ano + (R.parcial ? ' (ano ainda aberto)' : '')) +
    row('Rendimento', anualEur(A.rend) + ' · ' + anualEur(A.rendMedia) + '/mês') +
    row('Despesa', anualEur(A.desp) + ' · ' + anualEur(A.despMedia) + '/mês') +
    row('Poupança', anualEur(A.poup) + ' · taxa ' + anualPct(A.taxa) + ' (alvo ' + d.alvo_taxa + '%)', A.taxa >= d.alvo_taxa ? 'cx-pos' : 'cx-neg') +
    row('Investido (XTB) · reserva', anualEur(A.invest) + ' · ' + anualEur(A.reserva)) +
    (R.cats.length ? row('Maiores despesas', R.cats.slice(0, 3).map(c => c.nome + ' ' + anualEur(c.ano)).join(' · ')) : '') +
    (vd != null ? row('Despesa face a ' + (d.ano - 1) + ' (mesmos ' + R.comuns.length + ' meses)', (vd >= 0 ? '+' : '') + anualPct(vd), vd > 0 ? 'cx-neg' : 'cx-pos') : '') +
    (A.extra || A.capE || A.capS ? row('À parte: extraordinárias · capital', anualEur(A.extra) + ' · ' + anualEur(A.capE - A.capS)) : '') +
    (R.antigo ? '<div class="q">Inclui meses antes de ' + d.media_desde + ': extractos incompletos, leitura indicativa.</div>' : '');
}
