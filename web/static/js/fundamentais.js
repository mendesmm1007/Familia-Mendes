// Pesquisa · Empresas: Tabela de Analise, Comparador e numeros da ficha (historico + DCF invertido).
// Dados de /api/investimentos/fundamentais (Yahoo; anos gravados na BD). Depende de investir.js.
let pqVista = 'lista', fdDados = null, fdPedido = null, fdFalhou = false, fdOrd = ['desc', -1], fdCmpChart = null, fdFicChart = null;
let fdCmp = {t: null, m: 'receita', base: false};
const FD_COR = ['#C9A84C', '#3B6E8F', '#247A4C', '#B4532A'];

function fdCarregar() {
  if (fdDados) return Promise.resolve(fdDados);
  return fdPedido ??= fetch('/api/investimentos/fundamentais').then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)))
    .then(d => { fdDados = d; fdFalhou = false; return d; })
    .catch(e => { fdFalhou = true; throw e; })
    .finally(() => { fdPedido = null; });
}

const fdNum = (v, d = 1) => v.toLocaleString('pt-PT', {minimumFractionDigits: d, maximumFractionDigits: d});
const fdX = v => v == null ? '—' : fdNum(v, 1);
const fdP = v => v == null ? '—' : fdNum(v * 100, 1) + '%';
const fdPs = v => v == null ? '—' : (v > 0 ? '+' : '') + fdNum(v * 100, 1) + '%';
const fdSim = m => m === 'EUR' ? '€' : m === 'USD' ? '$' : ' ' + m;
const fdM = (v, m) => v == null ? '—' : Math.abs(v) >= 1e9 ? fdNum(v / 1e9, 1) + ' MM' + fdSim(m) : fdNum(v / 1e6, 0) + ' M' + fdSim(m);
const fdU = (v, m) => v == null ? '—' : fdNum(v, 2) + ' ' + fdSim(m).trim();
const fdAno = h => h.fim.slice(0, 4);

// Cor por celula: multiplos face a media dos anos guardados da propria empresa; qualidade com limites fixos.
const fdRel = (v, med) => v == null || med == null ? '' : v <= med * 0.9 ? 'v' : v <= med * 1.1 ? 'a' : 'r';
const fdMin = (v, bom, med) => v == null ? '' : v >= bom ? 'v' : v >= med ? 'a' : 'r';
const FD_COLS = [
  {k: 'desc', n: 'vs valor', d: -1, v: x => x.desc == null ? null : x.desc / 100, f: (v, x) => pqDescTxt(x), c: v => v == null ? '' : v >= 0.3 ? 'v' : v >= 0 ? 'a' : 'r',
    t: 'Preço face ao valor intrínseco (JF; Workolic quando a regra prudente se aplica). Verde: na zona de compra.'},
  {k: 'pl', n: 'P/L', d: 1, v: (x, F) => F.actual.pl, f: (v, x, F) => fdX(v) + (F.actual.lucro_extra ? '*' : ''), c: (v, F) => fdRel(v, F.medias.pl), med: 'pl'},
  {k: 'pl_futuro', n: 'P/L fut.', d: 1, v: (x, F) => F.actual.pl_futuro, c: (v, F) => fdRel(v, F.medias.pl), med: 'pl'},
  {k: 'p_fcf', n: 'P/FCL', d: 1, v: (x, F) => F.actual.p_fcf, c: (v, F) => fdRel(v, F.medias.p_fcf), med: 'p_fcf'},
  {k: 'ev_ebitda', n: 'EV/EBITDA', d: 1, v: (x, F) => F.actual.ev_ebitda, c: (v, F) => fdRel(v, F.medias.ev_ebitda), med: 'ev_ebitda'},
  {k: 'p_vpa', n: 'P/VPA', d: 1, v: (x, F) => F.actual.p_vpa, c: (v, F) => fdRel(v, F.medias.p_vpa), med: 'p_vpa'},
  {k: 'fcf_yield', n: 'FCF yield', d: -1, p: 1, v: (x, F) => F.actual.fcf_yield, c: v => fdMin(v, 0.04, 0.025)},
  {k: 'margem_op', n: 'Marg. op.', d: -1, p: 1, v: (x, F) => F.actual.margem_op, c: v => fdMin(v, 0.25, 0.15)},
  {k: 'roic', n: 'ROIC', d: -1, p: 1, v: (x, F) => F.actual.roic, c: v => fdMin(v, 0.2, 0.1)},
  {k: 'divida_liq_ebitda', n: 'Dív. líq./EBITDA', d: 1, v: (x, F) => F.actual.divida_liq_ebitda, f: v => v == null ? '—' : v < 0 ? 'caixa líq.' : fdX(v), c: v => v == null ? '' : v <= 1 ? 'v' : v <= 2.5 ? 'a' : 'r'},
  {k: 'cagr_receita', n: 'Receita/ano', d: -1, p: 1, v: (x, F) => F.actual.cagr_receita, c: v => fdMin(v, 0.1, 0.05)},
  {k: 'cagr_fcf_acao', n: 'FCF/acção/ano', d: -1, p: 1, v: (x, F) => F.actual.cagr_fcf_acao, c: v => fdMin(v, 0.1, 0.05)},
  {k: 'g_implicito', n: 'Cresc. exigido', d: 1, p: 1, v: (x, F) => F.dcf.g_implicito,
    f: (v, x, F) => v == null ? '—' : (F.dcf.limite === 'acima' ? '> ' : F.dcf.limite === 'abaixo' ? '< ' : '') + fdP(v),
    c: (v, F) => { const h = F.actual.cagr_receita; return v == null || h == null ? '' : v <= h ? 'v' : v <= h + 0.05 ? 'a' : 'r'; },
    t: 'Crescimento anual do FCF, durante 10 anos, que o preço de hoje exige para render o retorno alvo. Verde: abaixo do crescimento histórico da receita.'},
  {k: 'div_yield', n: 'Dividendo', d: -1, p: 1, v: (x, F) => F.actual.div_yield, c: () => ''},
  {k: 'recompra_yield', n: 'Recompras', d: -1, p: 1, v: (x, F) => F.actual.recompra_yield, c: () => ''},
];

function pqMudarVista(v) {
  pqVista = v;
  renderEmpresas();
}
function fdVistas() {
  return '<div class="pq-chips fd-vistas" role="tablist" aria-label="Vista">' + [['lista', 'Lista e ficha'], ['tabela', 'Tabela de análise'], ['comparar', 'Comparar']]
    .map(([k, n]) => '<button role="tab" aria-selected="' + (pqVista === k) + '" class="' + (pqVista === k ? 'on' : '') + '" onclick="pqMudarVista(\'' + k + '\')">' + n + '</button>').join('') + '</div>';
}
function fdRender() {
  const el = document.getElementById('fdConteudo');
  if (!el) return;
  if (!fdDados) {
    el.innerHTML = '<div class="card pq-vazio">' + (fdFalhou ? 'Não foi possível ler os números. <button class="btn btn-secondary btn-sm" onclick="fdFalhou=false;fdRender()">Tentar de novo</button>'
      : 'A ler os números das empresas… Na primeira leitura da semana pode demorar até um minuto.') + '</div>';
    if (!fdFalhou) fdCarregar().then(fdRender, fdRender);
    return;
  }
  if (pqVista === 'tabela') fdTabela(el); else fdComparar(el);
}

// ── Tabela de Análise ──
function fdOrdenar(k) {
  const c = FD_COLS.find(x => x.k === k);
  fdOrd = fdOrd[0] === k ? [k, -fdOrd[1]] : [k, c.d];
  fdLinhasTabela();
}
function fdTabela(el) {
  const svg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
  el.innerHTML = '<div class="card fd-card"><div class="fd-cab"><label class="pq-srch">' + svg +
    '<input id="fdQ" type="search" placeholder="Pesquisar empresa, ticker ou sector" autocomplete="off" aria-label="Pesquisar empresa" oninput="pqQ=this.value;fdLinhasTabela()"></label>' +
    '<div class="pq-chips" id="fdChips"></div></div><div class="fd-wrap"><table class="fd-t"><thead id="fdHead"></thead><tbody id="fdBody"></tbody></table></div>' +
    '<div class="fd-leg"><span><i class="v"></i>melhor</span><span><i class="a"></i>neutro</span><span><i class="r"></i>pior</span>' +
    '<p>Múltiplos (P/L, P/L futuro, P/FCL, EV/EBITDA, P/VPA): face à mediana da própria empresa nos anos guardados; verde 10% ou mais abaixo, vermelho 10% ou mais acima. ' +
    'Qualidade com limites fixos: FCF yield 4% / 2,5%; margem operacional 25% / 15%; ROIC 20% / 10%; dívida líquida até 1x / 2,5x o EBITDA; crescimento 10% / 5% ao ano. ' +
    '<b>Cresc. exigido</b>: crescimento do FCF, em 10 anos e depois 3%, que o preço de hoje exige para render ' + fdP(fdDados.retorno_alvo) + ' ao ano; verde quando fica abaixo do que a receita já cresceu. ' +
    '* lucro inclui ganhos fora da operação (o P/L parece mais baixo do que é). Fonte: ' + esc(fdDados.fonte) + ', revisto semanalmente; o histórico cresce um ano por exercício.</p></div></div>';
  document.getElementById('fdQ').value = pqQ;
  fdLinhasTabela();
}
function fdLinhasTabela() {
  const base = pqBusca(), filtro = PQ_FILTROS.find(k => k[0] === pqFiltro)[2];
  document.getElementById('fdChips').innerHTML = PQ_FILTROS.map(([k, n, fn]) => '<button class="' + (pqFiltro === k ? 'on' : '') + '" onclick="pqFiltro=\'' + k + '\';fdLinhasTabela()">' + n + ' · ' + base.filter(fn).length + '</button>').join('');
  document.getElementById('fdHead').innerHTML = '<tr><th class="fd-emp">Empresa</th><th class="r">Preço</th>' + FD_COLS.map(c =>
    '<th class="r" scope="col"' + (c.t ? ' title="' + esc(c.t) + '"' : '') + ' aria-sort="' + (fdOrd[0] === c.k ? (fdOrd[1] > 0 ? 'ascending' : 'descending') : 'none') + '"><button onclick="fdOrdenar(\'' + c.k + '\')">' + c.n +
    (fdOrd[0] === c.k ? (fdOrd[1] > 0 ? ' ↑' : ' ↓') : '') + '</button></th>').join('') + '</tr>';
  const E = fdDados.empresas, col = FD_COLS.find(c => c.k === fdOrd[0]);
  const linhas = base.filter(filtro).map(x => ({x, F: E[x.t] && !E[x.t].erro ? E[x.t] : null}));
  const val = r => r.F || col.k === 'desc' ? col.v(r.x, r.F || {}) : null;
  linhas.sort((a, b) => { const va = val(a), vb = val(b); return va == null ? 1 : vb == null ? -1 : (va - vb) * fdOrd[1]; });
  document.getElementById('fdBody').innerHTML = linhas.map(({x, F}) => {
    const cel = FD_COLS.map(c => {
      if (!F && c.k !== 'desc') return '<td class="r q">—</td>';
      const v = c.v(x, F || {}), cor = c.c(v, F || {});
      const tit = c.med && F && F.medias[c.med] != null ? ' title="Mediana dos anos guardados: ' + fdX(F.medias[c.med]) + '"' : '';
      return '<td class="r' + (cor ? ' fd-' + cor : '') + '"' + tit + '>' + (c.f ? c.f(v, x, F || {}) : c.p ? fdP(v) : fdX(v)) + '</td>';
    }).join('');
    return '<tr tabindex="0" onclick="fdAbrir(\'' + esc(x.t) + '\')" onkeydown="if(event.key===\'Enter\')fdAbrir(\'' + esc(x.t) + '\')"><th class="fd-emp" scope="row"><span class="tk">' + esc(x.t) + '</span><span class="nm">' + esc(x.nome) +
      (x.tens != null ? ' <span class="cx-chip">tens</span>' : '') + '</span>' + (!F ? '<span class="q">' + esc((E[x.t] && E[x.t].erro) || 'sem dados') + '</span>' : '') + '</th>' +
      '<td class="r">' + pqPx(x.preco, x.moeda) + '</td>' + cel + '</tr>';
  }).join('') || '<tr><td colspan="' + (FD_COLS.length + 2) + '" class="pq-vazio">Nenhuma empresa neste filtro.</td></tr>';
}
function fdAbrir(t) {
  pqVista = 'lista';
  renderEmpresas();
  pqAbrir(t);
}

// ── Comparador ──
const FD_MET = [
  ['receita', 'Receita', 'm'], ['res_operacional', 'Resultado operacional', 'm'], ['fcf', 'Free cash flow', 'm'], ['fcf_acao', 'FCF por acção', 'u'],
  ['eps', 'EPS', 'u'], ['margem_op', 'Margem operacional', 'p'], ['margem_fcf', 'Margem FCF', 'p'], ['roic', 'ROIC', 'p'],
  ['pl', 'P/L no fecho do ano', 'x'], ['acoes', 'Acções em circulação', 'n'],
];
function fdCmpIni() {
  if (fdCmp.t) return;
  const E = fdDados.empresas, ok = x => E[x.t] && !E[x.t].erro;
  const tens = pqDados.linhas.filter(x => x.tens != null && ok(x)).map(x => x.t);
  fdCmp.t = (tens.length ? tens : pqDados.linhas.filter(ok).map(x => x.t)).slice(0, 3);
}
function fdCmpTirar(t) { fdCmp.t = fdCmp.t.filter(x => x !== t); fdRender(); }
function fdCmpPor(t) { if (t && !fdCmp.t.includes(t) && fdCmp.t.length < 4) fdCmp.t.push(t); fdRender(); }
function fdComparar(el) {
  fdCmpIni();
  const E = fdDados.empresas, M = FD_MET.find(m => m[0] === fdCmp.m), tipo = M[2];
  const sel = fdCmp.t.filter(t => E[t] && !E[t].erro);
  const moedas = new Set(sel.map(t => E[t].moeda)), absoluto = tipo === 'm' || tipo === 'u' || tipo === 'n';
  const base = absoluto && (fdCmp.base || moedas.size > 1 || tipo === 'n');
  const disp = pqDados.linhas.filter(x => !fdCmp.t.includes(x.t) && E[x.t] && !E[x.t].erro);
  el.innerHTML = '<div class="card fd-card fd-cmp"><div class="fd-cmp-cab"><div class="fd-tks">' +
    fdCmp.t.map((t, i) => '<span class="fd-tk" style="--c:' + FD_COR[i] + ';"><i></i>' + esc(t) + '<button aria-label="Tirar ' + esc(t) + '" onclick="fdCmpTirar(\'' + esc(t) + '\')">×</button></span>').join('') +
    (fdCmp.t.length < 4 ? '<select aria-label="Juntar empresa" onchange="fdCmpPor(this.value)"><option value="">+ empresa</option>' + disp.map(x => '<option value="' + esc(x.t) + '">' + esc(x.t + ' · ' + x.nome) + '</option>').join('') + '</select>' : '') +
    '</div><div class="pq-chips">' + FD_MET.map(([k, n]) => '<button class="' + (fdCmp.m === k ? 'on' : '') + '" onclick="fdCmp.m=\'' + k + '\';fdRender()">' + n + '</button>').join('') + '</div>' +
    (absoluto && tipo !== 'n' ? '<label class="fd-base"><input type="checkbox" ' + (base ? 'checked' : '') + (moedas.size > 1 ? ' disabled' : '') + ' onchange="fdCmp.base=this.checked;fdRender()"> Base 100 no primeiro ano' + (moedas.size > 1 ? ' (moedas diferentes)' : '') + '</label>' : '') +
    '</div>' + (sel.length ? '<div class="fd-chart"><canvas id="fdCmpChart" role="img" aria-label="' + esc(M[1]) + ' por ano"></canvas></div><div class="fd-wrap"><table class="cx-table" id="fdCmpTab"></table></div>' : '<div class="pq-vazio">Escolhe até 4 empresas.</div>') +
    '<p class="fd-nota">Anos fiscais de cada empresa (a Apple fecha em Setembro, a Microsoft em Junho). Fonte: ' + esc(fdDados.fonte) + '; o histórico cresce um ano por exercício.</p></div>';
  if (!sel.length) return;
  const anos = [...new Set(sel.flatMap(t => E[t].historico.map(fdAno)))].sort();
  const serie = t => {
    const H = E[t].historico, por = Object.fromEntries(H.map(h => [fdAno(h), h[fdCmp.m]]));
    const ini = H.map(h => h[fdCmp.m]).find(v => v != null && v > 0);
    return anos.map(a => por[a] == null ? null : base ? (ini ? por[a] / ini * 100 : null) : tipo === 'p' ? por[a] * 100 : tipo === 'm' || tipo === 'n' ? por[a] / 1e9 : por[a]);
  };
  const fmt = v => v == null ? '—' : base ? fdNum(v, 0) : tipo === 'p' ? fdNum(v, 1) + '%' : tipo === 'm' ? fdNum(v, 1) + ' MM' : tipo === 'n' ? fdNum(v, 2) + ' mil M' : fdNum(v, 2);
  if (fdCmpChart) fdCmpChart.destroy();
  fdCmpChart = new Chart(document.getElementById('fdCmpChart'), {type: 'line',
    data: {labels: anos, datasets: sel.map(t => ({label: t, data: serie(t), borderColor: FD_COR[fdCmp.t.indexOf(t)], backgroundColor: FD_COR[fdCmp.t.indexOf(t)], borderWidth: 2, tension: .25, pointRadius: 3, spanGaps: true}))},
    options: {responsive: true, maintainAspectRatio: false, interaction: {mode: 'index', intersect: false},
      plugins: {legend: {display: false}, tooltip: {callbacks: {label: c => ' ' + c.dataset.label + ': ' + fmt(c.raw) + (!base && (tipo === 'm' || tipo === 'u') ? ' ' + fdSim(E[c.dataset.label].moeda).trim() : '')}}},
      scales: {x: {grid: {display: false}, ticks: {font: {size: 11}}}, y: {ticks: {font: {size: 10}, callback: v => fmt(v)}}}}});
  const delta = H => {
    const v = H.filter(h => h[fdCmp.m] != null), a = v[0], b = v[v.length - 1];
    if (!a || a === b) return '—';
    const n = Math.round((Date.parse(b.fim) - Date.parse(a.fim)) / 31557600000);
    if (tipo === 'p') return (b[fdCmp.m] - a[fdCmp.m] >= 0 ? '+' : '') + fdNum((b[fdCmp.m] - a[fdCmp.m]) * 100, 1) + ' pp';
    if (tipo === 'x') return fdX(a[fdCmp.m]) + ' → ' + fdX(b[fdCmp.m]);
    return a[fdCmp.m] > 0 && b[fdCmp.m] > 0 && n ? fdPs(Math.pow(b[fdCmp.m] / a[fdCmp.m], 1 / n) - 1) + '/ano' : '—';
  };
  document.getElementById('fdCmpTab').innerHTML = '<thead><tr><th>Empresa</th>' + anos.map(a => '<th class="r">' + a + '</th>').join('') + '<th class="r">Variação</th></tr></thead><tbody>' +
    sel.map(t => '<tr><td><span class="fd-dot" style="background:' + FD_COR[fdCmp.t.indexOf(t)] + ';"></span><b>' + esc(t) + '</b>' + (!base && (tipo === 'm' || tipo === 'u') ? ' <span class="q">' + esc(E[t].moeda) + '</span>' : '') + '</td>' +
      serie(t).map(v => '<td class="r">' + fmt(v) + '</td>').join('') + '<td class="r"><b>' + delta(E[t].historico) + '</b></td></tr>').join('') + '</tbody>';
}

// ── Ficha: numeros, historico e DCF invertido ──
function fdSeccaoFicha(x) {
  if (!fdDados) {
    if (!fdFalhou && !fdPedido) fdCarregar().then(() => { if (pqSel === x.t) pqFicha(); }, () => { if (pqSel === x.t) pqFicha(); });
    return '<div class="rdd-sec"><h4>Números</h4><div class="q">' + (fdFalhou ? 'Não foi possível ler os números do Yahoo.' : 'A ler os números…') + '</div></div>';
  }
  const F = fdDados.empresas[x.t];
  if (!F || F.erro) return '<div class="rdd-sec"><h4>Números</h4><div class="q">Sem números do Yahoo para esta empresa' + (F && F.erro ? ' (' + esc(F.erro) + ')' : '') + '.</div></div>';
  const A = F.actual, H = F.historico, m = F.moeda, D = F.dcf, T = F.ttm || {};
  const kv = (l, v, sub) => '<div><span class="q">' + l + '</span><b>' + v + '</b><span class="q">' + sub + '</span></div>';
  const med = k => F.medias[k] != null ? 'mediana ' + fdX(F.medias[k]) + ' (' + H.filter(h => h[k] != null).length + ' anos)' : 'sem mediana';
  let h = '<div class="rdd-sec"><h4>Números · ' + esc(fdDados.fonte) + '</h4><div class="pq-kv">' +
    kv('P/L', fdX(A.pl) + (A.lucro_extra ? '*' : ''), med('pl')) + kv('P/FCL', fdX(A.p_fcf), med('p_fcf')) +
    kv('ROIC', fdP(A.roic), 'margem operacional ' + fdP(A.margem_op)) + kv('Dívida líquida', A.divida_liq_ebitda == null ? '—' : A.divida_liq_ebitda < 0 ? 'caixa líquida' : fdX(A.divida_liq_ebitda) + 'x', 'face ao EBITDA') + '</div>' +
    (A.lucro_extra ? '<div class="q" style="margin-top:6px;">* O lucro líquido dos últimos 12 meses está acima do resultado operacional: inclui ganhos fora da operação e o P/L parece mais baixo do que é.</div>' : '');
  const linha = (n, f) => '<tr><td>' + n + '</td>' + H.map(y => '<td class="r">' + f(y) + '</td>').join('') + '<td class="r fd-12m">' + f(Object.assign({}, T, {margem_op: A.margem_op, margem_fcf: T.fcf != null && T.receita ? T.fcf / T.receita : null, roic: A.roic, pl: A.pl, p_fcf: A.p_fcf}), true) + '</td></tr>';
  h += '<div class="fd-chart fd-chart-s"><canvas id="fdFicChart" role="img" aria-label="Receita e free cash flow por ano"></canvas></div>' +
    '<div class="fd-wrap"><table class="cx-table fd-hist"><thead><tr><th>' + esc(m) + '</th>' + H.map(y => '<th class="r">' + fdAno(y) + '</th>').join('') + '<th class="r fd-12m">12M</th></tr></thead><tbody>' +
    linha('Receita', y => fdM(y.receita, m)) + linha('Margem operacional', y => fdP(y.margem_op)) + linha('Lucro líquido', y => fdM(y.res_liquido, m)) +
    linha('Free cash flow', y => fdM(y.fcf, m)) + linha('Margem FCF', y => fdP(y.margem_fcf)) + linha('FCF por acção', y => fdU(y.fcf_acao, m)) +
    linha('EPS', y => fdU(y.eps, m)) + linha('Acções (mil M)', y => y.acoes == null ? '—' : fdNum(y.acoes / 1e9, 2)) + linha('ROIC', y => fdP(y.roic)) +
    linha('P/L no fecho', y => fdX(y.pl)) + linha('P/FCL no fecho', y => fdX(y.p_fcf)) + '</tbody></table></div>' +
    '<div class="q">Anos fiscais' + (F.ttm_fim ? '; 12M até ' + p2data(F.ttm_fim) : '') + '. Múltiplos de cada ano com o preço no fecho do exercício. O Yahoo dá 4 anos; os seguintes ficam guardados e o histórico cresce.</div></div>';

  const r = fdP(D.retorno), gh = A.cagr_receita, gf = A.cagr_fcf_acao, n = A.cagr_anos;
  h += '<div class="rdd-sec"><h4>O que o preço exige · DCF invertido</h4>';
  if (D.g_implicito == null) h += '<div class="q">' + esc(D.motivo || 'Sem dados suficientes') + '.</div>';
  else {
    const g = D.g_implicito, folga = gh != null ? g - gh : null;
    const [cls, txt] = folga == null ? ['dash', 'Sem crescimento histórico para comparar.'] : folga <= 0 ? ['green', 'O preço exige menos do que a empresa já fez.'] : folga <= 0.05 ? ['gold', 'O preço exige um pouco mais do que a empresa já fez.'] : ['red', 'O preço exige bastante mais do que a empresa já fez.'];
    h += '<div class="fd-dcf"><div><span class="q">Crescimento do FCF exigido</span><b>' + (D.limite === 'acima' ? '> ' : D.limite === 'abaixo' ? '< ' : '') + fdP(g) + '/ano</b><span class="q">10 anos, depois 3%, para render ' + r + '/ano</span></div>' +
      '<div><span class="q">Receita nos últimos ' + (n || '—') + ' anos</span><b>' + fdPs(gh) + '/ano</b><span class="q">FCF por acção ' + fdPs(gf) + '/ano</span></div></div>' +
      '<div class="cx-alert ' + cls + '"><b>' + txt + '</b>' + (D.preco_ao_ritmo_historico ? ' Ao ritmo da receita (' + fdP(D.g_referencia) + '/ano), o preço para render ' + r + ' seria ' + pqPx(D.preco_ao_ritmo_historico, F.moeda_preco) + ' (hoje ' + pqPx(A.preco, F.moeda_preco) + ').' : '') + '</div>' +
      (T.fcf != null && T.res_liquido > 0 && T.fcf / T.res_liquido < 0.6 ? '<div class="cx-alert dash">O FCF dos últimos 12 meses é só ' + fdP(T.fcf / T.res_liquido) + ' do lucro líquido (investimento elevado ou ganhos fora da operação). Enquanto assim for, este número exagera o que o preço exige.</div>' : '') +
      '<div class="q">É uma verificação: o valor justo continua a ser o da Jornada Financeira. FCF dos últimos 12 meses: ' + fdM(D.fcf_ttm, F.moeda_preco) + '.</div>';
  }
  return h + '</div>';
}
function fdDesenharFicha(x) {
  if (fdFicChart) { fdFicChart.destroy(); fdFicChart = null; }
  const c = document.getElementById('fdFicChart'), F = fdDados && fdDados.empresas[x.t];
  if (!c || !F || F.erro) return;
  const H = F.historico;
  fdFicChart = new Chart(c, {type: 'bar', data: {labels: H.map(fdAno), datasets: [
    {label: 'Receita', data: H.map(y => y.receita == null ? null : y.receita / 1e9), backgroundColor: 'rgba(59,110,143,0.55)', borderRadius: 4},
    {label: 'Free cash flow', data: H.map(y => y.fcf == null ? null : y.fcf / 1e9), backgroundColor: '#C9A84C', borderRadius: 4},
  ]}, options: {responsive: true, maintainAspectRatio: false, plugins: {legend: {labels: {boxWidth: 10, font: {size: 11}}},
    tooltip: {callbacks: {label: k => ' ' + k.dataset.label + ': ' + fdNum(k.raw, 1) + ' MM' + fdSim(F.moeda)}}},
    scales: {x: {grid: {display: false}}, y: {ticks: {font: {size: 10}, callback: v => fdNum(v, 0) + ' MM'}}}}});
}
