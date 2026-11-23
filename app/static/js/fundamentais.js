// Pesquisa · Empresas: Tabela de Analise, Comparador e numeros da ficha (historico + DCF invertido).
// Dados de /api/investimentos/fundamentais (Yahoo; anos gravados na BD). Depende de investir.js.
let pqVista = 'lista', fdDados = null, fdPedido = null, fdFalhou = false, fdOrd = ['desc', -1], fdCmpChart = null, fdFicChart = null;
let fdCmp = {t: null, m: 'receita', base: false}, fdQualMin = 0;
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
  {k: 'nivel', n: 'Nível', d: -1, v: (x, F) => F.avaliacao && F.avaliacao.niveis && F.avaliacao.niveis.elegivel ? F.avaliacao.niveis.actual / F.avaliacao.niveis.niveis.length : null,
    f: (v, x, F) => { const N = F.avaliacao && F.avaliacao.niveis; return !N || !N.elegivel ? '—' : N.actual + ' de ' + N.niveis.length; },
    c: v => v == null ? '' : v > 0 ? 'v' : 'a', t: 'Níveis de compra por fases atingidos pelo preço (consoante a qualidade e a volatilidade; o primeiro nunca acima de 30% abaixo do valor justo).'},
  {k: 'qualidade', n: 'Qualidade', d: -1, v: (x, F) => F.avaliacao ? F.avaliacao.qualidade.score : null, f: v => v == null ? '—' : String(v), c: v => v == null ? '' : v >= 80 ? 'v' : v >= 60 ? 'a' : 'r',
    t: 'Score de qualidade 0-100: crescimento, rentabilidade, solidez e accionista.'},
  {k: 'preco_cat', n: 'Preço', d: -1, v: (x, F) => F.avaliacao ? F.avaliacao.preco.valor : null, f: (v, x, F) => F.avaliacao && F.avaliacao.preco.categoria || '—',
    c: v => v == null ? '' : v >= 0.5 ? 'v' : v > -0.5 ? 'a' : 'r', t: 'Categoria de preço: desconto face ao valor JF (50%), múltiplos face à mediana própria (25%) e ao sector (25%).'},
  {k: 'pl', n: 'P/L', d: 1, v: (x, F) => F.actual.pl, f: (v, x, F) => fdX(v) + (F.actual.lucro_extra ? '*' : ''), c: (v, F) => fdRel(v, F.medias.pl), med: 'pl'},
  {k: 'pl_futuro', n: 'P/L fut.', d: 1, v: (x, F) => F.actual.pl_futuro, c: (v, F) => fdRel(v, F.medias.pl), med: 'pl'},
  {k: 'peg', n: 'PEG', d: 1, v: (x, F) => F.avaliacao ? F.avaliacao.peg : null, c: v => v == null ? '' : v <= 1.5 ? 'v' : v <= 2.5 ? 'a' : 'r',
    t: 'P/L futuro a dividir pelo crescimento esperado do EPS.'},
  {k: 'vs_sector', n: 'vs sector', d: 1, v: (x, F) => F.avaliacao && F.avaliacao.preco.razao_sector != null ? F.avaliacao.preco.razao_sector - 1 : null, f: v => fdPs(v),
    c: v => v == null ? '' : v <= -0.1 ? 'v' : v <= 0.1 ? 'a' : 'r', t: 'Múltiplos (P/L, P/FCL, EV/EBITDA) face à mediana do grupo de sector, sem a própria empresa.'},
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
  return '<div class="pq-chips fd-vistas" role="tablist" aria-label="Vista">' + [['lista', 'Lista e ficha'], ['tabela', 'Tabela de análise'], ['radar', 'Radar'], ['mapa', 'Mapa'], ['comparar', 'Comparar']]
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
  if (pqVista === 'tabela') fdTabela(el); else if (pqVista === 'radar') fdRadar(el); else if (pqVista === 'mapa' && typeof fdMapa === 'function') fdMapa(el); else fdComparar(el);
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
    '<div class="pq-chips" id="fdChips"></div><div class="fd-barra"><div class="pq-chips" id="fdQual"></div><button class="btn btn-secondary btn-sm" onclick="fdGlossario()">Glossário</button></div></div><div class="fd-wrap"><table class="fd-t"><thead id="fdHead"></thead><tbody id="fdBody"></tbody></table></div>' +
    '<div class="fd-leg"><span><i class="v"></i>melhor</span><span><i class="a"></i>neutro</span><span><i class="r"></i>pior</span>' +
    '<p>Múltiplos (P/L, P/L futuro, P/FCL, EV/EBITDA, P/VPA): face à mediana da própria empresa nos anos guardados; verde 10% ou mais abaixo, vermelho 10% ou mais acima. ' +
    'Qualidade com limites fixos: FCF yield 4% / 2,5%; margem operacional 25% / 15%; ROIC 20% / 10%; dívida líquida até 1x / 2,5x o EBITDA; crescimento 10% / 5% ao ano. ' +
    '<b>Cresc. exigido</b>: crescimento do FCF, em 10 anos e depois 3%, que o preço de hoje exige para render ' + fdP(fdDados.retorno_alvo) + ' ao ano; verde quando fica abaixo do que a receita já cresceu. ' +
    '<b>Qualidade</b> 80 / 60; <b>Preço</b> e <b>vs sector</b> explicados no glossário; <b>PEG</b> até 1,5 / 2,5. ' +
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
  document.getElementById('fdQual').innerHTML = [[0, 'Qualquer qualidade'], [60, 'Qualidade ≥ 60'], [80, 'Qualidade ≥ 80']].map(([k, n]) =>
    '<button class="' + (fdQualMin === k ? 'on' : '') + '" onclick="fdQualMin=' + k + ';fdLinhasTabela()">' + n + '</button>').join('');
  const qOk = x => !fdQualMin || (E[x.t] && E[x.t].avaliacao && E[x.t].avaliacao.qualidade.score >= fdQualMin);
  const linhas = base.filter(filtro).filter(qOk).map(x => ({x, F: E[x.t] && !E[x.t].erro ? E[x.t] : null}));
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
    '<p class="fd-nota"><button class="fd-glink" onclick="fdGlossario()">Glossário</button> Anos fiscais de cada empresa (a Apple fecha em Setembro, a Microsoft em Junho). Fonte: ' + esc(fdDados.fonte) + '; o histórico cresce um ano por exercício.</p></div>';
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
    // Volta a desenhar a ficha seleccionada quando os numeros chegam (pode ja nao ser x: a ficha abre-se tambem pelo #ob-).
    if (!fdFalhou) fdCarregar().then(() => pqFicha(), () => pqFicha());
    return '<div class="rdd-sec"><h4>Números</h4><div class="q">' + (fdFalhou ? 'Não foi possível ler os números do Yahoo.' : 'A ler os números…') + '</div></div>';
  }
  const F = fdDados.empresas[x.t];
  if (!F || F.erro) return '<div class="rdd-sec"><h4>Números</h4><div class="q">Sem números do Yahoo para esta empresa' + (F && F.erro ? ' (' + esc(F.erro) + ')' : '') + '.</div></div>';
  const A = F.actual, H = F.historico, m = F.moeda, D = F.dcf, T = F.ttm || {}, AV = fdSeccaoAvaliacao(x);
  const kv = (l, v, sub) => '<div><span class="q">' + l + '</span><b>' + v + '</b><span class="q">' + sub + '</span></div>';
  const med = k => F.medias[k] != null ? 'mediana ' + fdX(F.medias[k]) + ' (' + H.filter(h => h[k] != null).length + ' anos)' : 'sem mediana';
  let h = AV + '<div class="rdd-sec"><h4>Números · ' + esc(fdDados.fonte) + ' <button class="fd-glink" onclick="fdGlossario()">Glossário</button></h4><div class="pq-kv">' +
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

  h += fdSeccaoSaude(F);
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
      (D.sensibilidade ? '<div class="pq-sub" style="margin-top:12px;">Sensibilidade: crescimento exigido ao FCF</div><div class="fd-wrap"><table class="cx-table fd-sens"><thead><tr><th>Retorno exigido</th>' +
        D.sensibilidade[0].g.map(x => '<th class="r">perpetuidade ' + fdP(x.g_terminal) + '</th>').join('') + '</tr></thead><tbody>' +
        D.sensibilidade.map(l => '<tr' + (Math.abs(l.retorno - D.retorno) < 1e-9 ? ' class="base"' : '') + '><td>' + fdP(l.retorno) + (Math.abs(l.retorno - D.retorno) < 1e-9 ? ' <span class="q">plano</span>' : '') + '</td>' +
          l.g.map(x => '<td class="r ' + (gh == null || x.g == null ? '' : x.g <= gh ? 'cx-pos' : x.g > gh + 0.05 ? 'cx-neg' : '') + '">' + (x.g == null ? '—' : (x.limite === 'acima' ? '> ' : x.limite === 'abaixo' ? '< ' : '') + fdP(x.g)) + '</td>').join('') + '</tr>').join('') +
        '</tbody></table></div><div class="q">Verde: abaixo do que a receita já cresceu (' + fdPs(gh) + '/ano). Quanto mais o número muda entre células, menos o resultado vale: é um intervalo, não um valor.</div>' : '') +
      '<div class="q">É uma verificação: o valor justo continua a ser o da Jornada Financeira. FCF dos últimos 12 meses: ' + fdM(D.fcf_ttm, F.moeda_preco) + '.</div>';
  }
  return h + '</div>';
}
// Saude financeira (K1): so informacao, nao entra nas regras do plano.
const FD_ZONA = {segura: ['Zona segura', 'rd-pos'], cinzenta: ['Zona cinzenta', 'rd-neu'], risco: ['Zona de risco', 'rd-neg']};
function fdSeccaoSaude(F) {
  const S = F.saude;
  if (!S) return '<div class="rdd-sec"><h4>Saúde financeira</h4><div class="q">Não se aplica a bancos e seguradoras (o balanço deles funciona de outra forma).</div></div>';
  const Z = S.z, P = S.f, C = S.accruals, ano = S.ano ? S.ano.slice(0, 4) : '';
  const pill = (t, c) => '<span class="rd-pill ' + c + '">' + t + '</span>';
  const fCls = P.pontos == null ? 'rd-cin' : P.pontos >= 7 ? 'rd-pos' : P.pontos >= 4 ? 'rd-neu' : 'rd-neg';
  const cCls = C.valor == null ? 'rd-cin' : C.valor <= 0 ? 'rd-pos' : C.valor <= 0.1 ? 'rd-neu' : 'rd-neg';
  const card = (t, v, p, txt) => '<div class="fd-sd"><span class="q">' + t + '</span><b>' + v + '</b>' + p + '<div class="q">' + txt + '</div></div>';
  let h = '<div class="rdd-sec"><h4>Saúde financeira · exercício de ' + ano + ' <span class="pq-auto">só informação, fora das regras do plano</span> <button class="fd-glink" onclick="fdGlossario(\'Altman Z\')">O que é?</button></h4><div class="fd-sds">' +
    card('Altman Z · risco de falência', Z.valor == null ? '—' : fdNum(Z.valor, 1), Z.zona ? pill(FD_ZONA[Z.zona][0], FD_ZONA[Z.zona][1]) : pill('não se aplica', 'rd-cin'), Z.motivo ? esc(Z.motivo) : 'acima de 3 = seguro; abaixo de 1,8 = risco' + (Z.nota ? '. ' + esc(Z.nota) : '')) +
    card('Piotroski F · melhorou ou piorou', P.pontos == null ? '—' : P.pontos + '/9', pill(P.leitura ? P.leitura.split(':')[0] : 'sem dados', fCls), P.avaliados < 9 && P.pontos != null ? P.avaliados + ' de 9 testes com dados' : '9 testes face ao ano anterior') +
    card('Accruals · lucro em dinheiro', C.valor == null ? '—' : fdPs(C.valor), pill(C.valor == null ? 'sem dados' : C.valor <= 0 ? 'bom' : C.valor <= 0.1 ? 'normal' : 'atenção', cCls), C.leitura ? esc(C.leitura) : '') + '</div>';
  if (P.criterios && P.criterios.length) h += '<details class="fd-pio"><summary>Ver os 9 testes do Piotroski</summary>' + P.criterios.map(c => '<div class="pl-ck"><span class="ic ' + (c.ok == null ? 'aviso' : c.ok ? 'ok' : 'viola') + '">' + (c.ok == null ? '?' : c.ok ? '✓' : '✕') + '</span><span>' + esc(c.nome) + '</span></div>').join('') + '</details>';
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

// ── Glossario (painel unico: Tabela, Comparar e ficha) ──
const FD_GLOSS = [
  ['Qualidade (0-100)', 'A qualidade do negócio em 4 blocos: crescimento, rentabilidade, solidez e accionista.', 'Acima de 80 é qualidade alta. A decomposição está na ficha.', 'Usa só os anos guardados (4 por agora): um ano excepcional pesa muito.'],
  ['Preço (5 níveis)', 'Junta o desconto face ao valor JF (50%), os múltiplos face à mediana própria (25%) e face ao sector (25%).', 'Muito barata ou barata = abaixo do que é normal para a empresa e para os pares.', 'Não substitui a zona de compra do plano (30% abaixo do valor justo).'],
  ['vs valor', 'Distância entre o preço e o valor justo (JF; Workolic se a regra prudente se aplicar).', '−30% ou mais = zona de compra do plano.', 'O valor justo é de terceiros e tem data; confirma-a na ficha.'],
  ['P/L', 'Preço a dividir pelo lucro por acção dos últimos 12 meses.', 'Quanto pagas por cada euro de lucro. Compara com a mediana da própria empresa.', 'Ganhos ou perdas fora da operação distorcem-no (marcado com *).'],
  ['P/L futuro', 'Preço a dividir pelo lucro esperado pelos analistas para os próximos 12 meses.', 'Abaixo do P/L actual = espera-se que o lucro cresça.', 'Depende das estimativas, que falham sobretudo em viragens de ciclo.'],
  ['PEG', 'P/L futuro a dividir pelo crescimento esperado do EPS (em pontos percentuais).', 'Perto de 1 = o preço está em linha com o crescimento; acima de 2,5 = caro para o crescimento.', 'Crescimentos muito altos de um só ano dão PEG baixo enganador.'],
  ['vs sector', 'Média dos múltiplos (P/L, P/FCL, EV/EBITDA) face à mediana do grupo de sector, sem a própria empresa.', 'Negativo = mais barata do que os pares.', 'Grupos com menos de 3 empresas não têm comparação. Negócios diferentes dentro do mesmo grupo.'],
  ['P/FCL', 'Valor de mercado a dividir pelo free cash flow dos últimos 12 meses.', 'Quanto pagas por cada euro de caixa que sobra depois do investimento.', 'Capex elevado (ex.: centros de dados) deprime o FCF e faz parecer cara uma empresa que está a investir.'],
  ['EV/EBITDA', 'Valor da empresa (mercado + dívida líquida) a dividir pelo EBITDA.', 'Compara empresas com dívidas diferentes.', 'Ignora o capex e os impostos.'],
  ['P/VPA', 'Valor de mercado a dividir pelo capital próprio.', 'Útil em bancos e seguradoras.', 'Recompras fortes reduzem o capital próprio e fazem-no disparar (ou ficar negativo).'],
  ['FCF yield', 'Free cash flow a dividir pelo valor de mercado (o inverso do P/FCL).', 'Acima de 4% é caixa abundante face ao preço.', 'Igual ao P/FCL: sensível ao capex do ano.'],
  ['Margem operacional', 'Resultado operacional a dividir pela receita.', 'Acima de 25% indica poder de preço.', 'Varia muito entre sectores: compara com os pares.'],
  ['ROIC', 'Resultado operacional depois de impostos a dividir pelo capital investido.', 'Acima de 20% é um negócio que cria valor com pouco capital.', 'Aquisições grandes e recompras mudam o denominador.'],
  ['Dívida líquida / EBITDA', 'Dívida menos caixa, a dividir pelo EBITDA.', 'Até 1x é confortável; "caixa líquida" = tem mais caixa do que dívida.', 'Leases e compromissos fora do balanço não entram.'],
  ['Receita/ano e FCF/acção/ano', 'Crescimento médio anual (CAGR) nos anos guardados.', 'Acima de 10% é crescimento forte.', 'Com 3-4 anos, um ano anormal pesa muito.'],
  ['Cresc. exigido', 'Crescimento anual do FCF, durante 10 anos (depois 3%), que o preço de hoje exige para render o retorno alvo do plano.', 'Abaixo do que a receita já cresceu = o preço exige menos do que a empresa já fez.', 'Exagera quando o FCF está deprimido por investimento.'],
  ['Altman Z', 'Pontuação de risco de falência a 2 anos: junta liquidez, lucros acumulados, rentabilidade do activo, valor de mercado face às dívidas e vendas face ao activo.', 'Acima de 3 = zona segura; 1,8 a 3 = zona cinzenta; abaixo de 1,8 = risco. Nas empresas de qualidade do universo costuma estar muito acima de 3.', 'Não se aplica a bancos e seguradoras, nem com capital próprio negativo (recompras). Lucros retidos negativos por recompras baixam-no sem haver risco.'],
  ['Piotroski F', 'Nove testes simples ao último ano face ao anterior: lucro, caixa, rentabilidade, dívida, liquidez, emissão de acções, margem e eficiência. Cada teste vale 1 ponto.', '7 a 9 = a empresa está a melhorar; 4 a 6 = neutro; 0 a 3 = vários indicadores a piorar.', 'Mede a direcção, não o nível: uma empresa excelente pode ter 5 num ano de investimento forte.'],
  ['Accruals', 'Parte do lucro que não entrou em dinheiro: (lucro líquido − fluxo de caixa operacional) a dividir pelo activo total.', 'Negativo = o lucro é todo dinheiro (bom). Acima de 10% = o lucro está muito acima da caixa: confirmar porquê.', 'Crescimento rápido com mais clientes a pagar a prazo também o sobe sem haver problema.'],
  ['Consenso dos analistas', 'Recomendações e preço-alvo médio dos analistas que seguem a empresa (Yahoo).', 'Contexto apenas.', 'Os analistas raramente recomendam vender; nunca entra nas regras do plano.'],
];
function fdGlossario(termo) {
  let el = document.getElementById('fdGloss');
  if (!el) {
    document.body.insertAdjacentHTML('beforeend', '<div id="fdGloss" class="fd-gloss" role="dialog" aria-modal="true" aria-label="Glossário" onclick="if(event.target===this)fdGlossFechar()"><div class="fd-gloss-p">' +
      '<div class="fd-gloss-c"><b>Glossário</b><button class="btn btn-secondary btn-sm" onclick="fdGlossFechar()">Fechar</button></div><div class="fd-gloss-l">' +
      FD_GLOSS.map(([n, m, l, e], i) => '<div class="fd-gloss-i" id="fdG' + i + '"><b>' + n + '</b><div>' + m + '</div><div><span class="q">Como se lê:</span> ' + l + '</div><div><span class="q">Quando engana:</span> ' + e + '</div></div>').join('') + '</div></div></div>');
    el = document.getElementById('fdGloss');
  }
  el.classList.add('on');
  document.addEventListener('keydown', fdGlossEsc);
  const i = termo ? FD_GLOSS.findIndex(g => g[0] === termo) : -1;
  if (i >= 0) document.getElementById('fdG' + i).scrollIntoView({block: 'start'});
}
function fdGlossFechar() { const el = document.getElementById('fdGloss'); if (el) el.classList.remove('on'); document.removeEventListener('keydown', fdGlossEsc); }
function fdGlossEsc(e) { if (e.key === 'Escape') fdGlossFechar(); }

// ── Ficha: qualidade, preco e consenso ──
const FD_REC = {strong_buy: 'compra forte', buy: 'compra', hold: 'manter', underperform: 'abaixo do mercado', sell: 'vender', strong_sell: 'venda forte', none: '—'};
function fdSeccaoAvaliacao(x) {
  const F = fdDados && fdDados.empresas[x.t], A = F && F.avaliacao;
  if (!A) return '';
  const Q = A.qualidade, P = A.preco, S = P.sinais, N = A.analistas;
  const cor = v => v == null ? '' : v >= 80 ? 'cx-pos' : v >= 60 ? '' : 'cx-neg';
  const fv = (i) => i.valor == null ? '—' : i.nome.startsWith('Anos') ? fdP(i.valor) : i.nome.startsWith('Dívida') ? (i.valor < 0 ? 'caixa líquida' : fdX(i.valor) + 'x') : i.nome.startsWith('Tendência') ? (i.valor >= 0 ? '+' : '') + fdNum(i.valor * 100, 1) + ' pp' : fdP(i.valor);
  const sn = v => v == null ? '<span class="q">sem dados</span>' : '<b class="' + (v >= 0.5 ? 'cx-pos' : v <= -0.5 ? 'cx-neg' : '') + '">' + (v > 0 ? '+' : '') + fdNum(v, 1) + '</b>';
  let h = '<div class="rdd-sec"><h4>Qualidade e preço <button class="fd-glink" onclick="fdGlossario()">Glossário</button></h4><div class="fd-av">' +
    '<div><span class="q">Qualidade</span><b class="' + cor(Q.score) + '">' + (Q.score == null ? '—' : Q.score + '/100') + '</b>' +
    Q.blocos.map(b => '<div class="fd-bl"><span>' + b.nome + '</span><span class="fd-br"><i style="width:' + (b.max ? b.pontos / b.max * 100 : 0).toFixed(0) + '%;"></i></span><span class="num">' + fdNum(b.pontos, 0) + '/' + fdNum(b.peso, 0) + '</span></div>').join('') + '</div>' +
    '<div><span class="q">Preço</span><b class="' + (P.valor == null ? '' : P.valor >= 0.5 ? 'cx-pos' : P.valor <= -0.5 ? 'cx-neg' : '') + '">' + (P.categoria || '—') + '</b>' +
    '<div class="an-row"><span>Desconto face ao valor justo <span class="q">' + fdNum(P.pesos.jf * 100, 0) + '%</span><div class="q">' + (A.desconto == null ? 'sem valor justo' : fdP(Math.abs(A.desconto)) + (A.desconto >= 0 ? ' abaixo de ' : ' acima de ') + pqPx(A.valor_justo, x.moeda)) + '</div></span>' + sn(S.jf) + '</div>' +
    '<div class="an-row"><span>Múltiplos face à mediana própria <span class="q">' + fdNum(P.pesos.proprio * 100, 0) + '%</span><div class="q">' + (P.razao_propria == null ? 'sem histórico' : fdPs(P.razao_propria - 1) + ' face à mediana') + '</div></span>' + sn(S.proprio) + '</div>' +
    '<div class="an-row"><span>Múltiplos face ao sector <span class="q">' + fdNum(P.pesos.sector * 100, 0) + '%</span><div class="q">' + (P.sector ? fdPs(P.razao_sector - 1) + ' face a ' + esc(A.grupo) + ' (' + P.sector.n + ' pares)' : esc(A.grupo) + ': menos de 2 pares') + '</div></span>' + sn(S.sector) + '</div>' +
    '<div class="an-row"><span>PEG<div class="q">' + (A.crescimento_eps_esperado != null ? 'crescimento esperado do EPS ' + fdPs(A.crescimento_eps_esperado) + '/ano' : 'sem estimativa') + '</div></span><b>' + fdX(A.peg) + '</b></div>' +
    '</div></div>';
  h += '<details class="fd-det"><summary>Decomposição do score</summary>' + Q.blocos.map(b => '<div class="pq-sub" style="margin-top:8px;">' + b.nome + ' · ' + fdNum(b.pontos, 1) + ' de ' + fdNum(b.max, 1) + '</div>' +
    b.itens.map(i => '<div class="an-row"><span>' + i.nome + '<div class="q">' + i.regra + '</div></span><b>' + fv(i) + ' <span class="q">' + (i.pontos == null ? 'sem dados' : fdNum(i.pontos, 1) + '/' + fdNum(i.max, 1)) + '</span></b></div>').join('')).join('') +
    (Q.cobertura < 1 ? '<div class="q" style="margin-top:6px;">Faltam dados em ' + fdNum((1 - Q.cobertura) * 100, 0) + '% dos pesos: o score é a proporção dos pontos possíveis.</div>' : '') + '</details>';
  h += fdAvisosQualidade(A) + fdSeccaoNiveis(x, A) + fdSeccaoGrafico(x, A);
  if (A.mudanca) h += '<div class="cx-alert dash">Desde ' + p2data(A.mudanca.desde) + ': preço ' + esc(A.mudanca.categoria_antes || '—') + ' → ' + esc(P.categoria || '—') + ', qualidade ' + (A.mudanca.score_antes ?? '—') + ' → ' + (Q.score ?? '—') + '.</div>';
  if (N && N.n) {
    const tot = N.compra_forte + N.compra + N.manter + N.vender + N.vender_forte, w = v => (tot ? v / tot * 100 : 0).toFixed(1) + '%';
    h += '<div class="pq-sub" style="margin-top:14px;">Consenso dos analistas · ' + N.n + ' analistas · só contexto</div>' +
      '<div class="pq-cons"><i style="width:' + w(N.compra_forte + N.compra) + ';background:var(--success);"></i><i style="width:' + w(N.manter) + ';background:var(--text-4);"></i><i style="width:' + w(N.vender + N.vender_forte) + ';background:var(--danger);"></i></div>' +
      '<div class="cx-leg" style="margin-bottom:6px;"><span><b style="background:var(--success)"></b>' + (N.compra_forte + N.compra) + ' comprar</span><span><b style="background:var(--text-4)"></b>' + N.manter + ' manter</span><span><b style="background:var(--danger)"></b>' + (N.vender + N.vender_forte) + ' vender</span></div>' +
      '<div class="an-row"><span>Preço-alvo médio<div class="q">entre ' + pqPx(N.alvo_baixo, x.moeda) + ' e ' + pqPx(N.alvo_alto, x.moeda) + ' · recomendação média: ' + (FD_REC[N.recomendacao] || esc(N.recomendacao || '—')) + '</div></span><b>' + pqPx(N.alvo_medio, x.moeda) + (N.potencial != null ? ' <span class="' + (N.potencial >= 0 ? 'cx-pos' : 'cx-neg') + '">' + fdPs(N.potencial) + '</span>' : '') + '</b></div>' +
      '<div class="q">Os analistas raramente recomendam vender. Não entra nas regras do plano.</div>';
  }
  return h + '</div>';
}

const FD_ESC = {baixa: 'baixa', media: 'média', alta: 'alta'};
function fdAvisosQualidade(A) {
  let h = '';
  const C = A.ciclica, I = A.fcf_investimento;
  if (C) h += '<div class="cx-alert dash">Cíclica (' + esc(C.motivo) + '): margem operacional actual ' + fdP(C.margem_actual) + ' face à média de ' + fdP(C.margem_media) + ' nos anos guardados.' +
    (C.pico ? ' <b>Margem em pico</b>: os múltiplos foram normalizados pela margem média (P/L normalizado ' + fdX(C.pl_normalizado) + '). O valor justo pode estar inflacionado pelo ciclo.' : C.vale ? ' Margem em vale: os múltiplos de hoje parecem caros, mas o lucro está deprimido.' : '') + '</div>';
  if (I && I.ultimo) h += '<div class="cx-alert dash">FCF negativo por investimento em ' + esc(I.ultimo.fim.slice(0, 4)) + ': o fluxo operacional é positivo e o capex está ' + fdP(I.ultimo.capex_vs_mediana) + ' acima da mediana. No score conta como ano com FCF positivo.</div>';
  else if (I && I.anos.length) h += '<div class="q" style="margin-top:6px;">FCF negativo por investimento em ' + I.anos.map(a => a.slice(0, 4)).join(', ') + ' (conta como positivo no score).</div>';
  return h;
}
let fdTecChart = null;
const FD_TEC_EST = {acima: 'acima das três médias (tendência a subir)', misto: 'entre as médias', abaixo: 'abaixo das três médias (a faca ainda está a cair)', 'a recuperar': 'a recuperar a média de 50 depois de uma queda'};
function fdSeccaoGrafico(x, A) {
  const N = A.niveis, nv = N && N.elegivel ? N.niveis.map(n => n.preco.toFixed(4)).join(',') : '';
  setTimeout(() => fetch('/api/investimentos/tecnico/' + encodeURIComponent(x.t) + '?niveis=' + nv).then(r => r.json()).then(d => fdDesenharTecnico(x, A, d)).catch(() => {
    const el = document.getElementById('fdTecInfo'); if (el) el.textContent = 'Sem cotações diárias.';
  }), 0);
  return '<div class="pq-sub" style="margin-top:14px;">Gráfico e pontos de entrada · médias de 50, 100 e 200 dias</div>' +
    '<div style="position:relative;height:280px;"><canvas id="fdTecC"></canvas></div><div id="fdTecInfo" class="q">A carregar cotações…</div>';
}
function fdDesenharTecnico(x, A, d) {
  const c = document.getElementById('fdTecC'), info = document.getElementById('fdTecInfo');
  if (!c || d.erro) { if (info) info.textContent = d.erro || ''; return; }
  const L = d.serie.map(p => p.d), linha = (label, k, cor, w, dash) => ({label, data: d.serie.map(p => p[k]), borderColor: cor, borderWidth: w, borderDash: dash || [], pointRadius: 0, tension: 0});
  const hor = (label, v, cor, dash) => ({label, data: L.map(() => v), borderColor: cor, borderWidth: 1, borderDash: dash, pointRadius: 0});
  const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || '#888';
  const N = A.niveis, pts = new Map(d.pontos.map(p => [p.d, p]));
  const ds = [linha('Preço', 'c', css('--text-1'), 1.6), linha('Média 50', 'm50', '#3b82f6', 1.2), linha('Média 100', 'm100', '#f59e0b', 1.2), linha('Média 200', 'm200', '#a855f7', 1.4)];
  if (A.valor_justo) ds.push(hor('Valor justo', A.valor_justo, css('--text-4'), [6, 4]));
  if (N && N.elegivel) N.niveis.forEach(n => ds.push(hor('Nível ' + n.n, n.preco, css('--success'), [3, 3])));
  ds.push({label: 'Ponto de entrada', type: 'scatter', data: d.serie.map(p => pts.has(p.d) ? p.c : null), pointRadius: 5, pointStyle: 'triangle', backgroundColor: css('--success'), borderColor: css('--success'), showLine: false});
  if (fdTecChart) fdTecChart.destroy();
  fdTecChart = new Chart(c, {type: 'line', data: {labels: L, datasets: ds}, options: {responsive: true, maintainAspectRatio: false, animation: false, interaction: {mode: 'index', intersect: false},
    plugins: {legend: {labels: {boxWidth: 10, font: {size: 10}, filter: i => !/^Nível [2-9]/.test(i.text)}}, tooltip: {filter: i => i.raw != null && !/^Nível|Valor justo/.test(i.dataset.label),
      callbacks: {label: i => i.dataset.label + ': ' + pqPx(i.raw, x.moeda) + (i.dataset.label === 'Ponto de entrada' ? ' (' + pts.get(L[i.dataIndex]).sinal + ')' : '')}}},
    scales: {x: {ticks: {maxTicksLimit: 8, font: {size: 10}}}, y: {ticks: {font: {size: 10}}}}}});
  const m = d.medias;
  info.innerHTML = 'Preço ' + (FD_TEC_EST[d.estado] || 'sem 200 dias de histórico') + '. Médias: 50d ' + pqPx(m[50], x.moeda) + ' · 100d ' + pqPx(m[100], x.moeda) + ' · 200d ' + pqPx(m[200], x.moeda) + '.' +
    (d.entrada_hoje ? ' <b class="cx-pos">Hoje é ponto de entrada (' + esc(d.sinal_hoje) + ').</b>' : d.sinal_hoje ? ' Sinal técnico hoje (' + esc(d.sinal_hoje) + '), mas o preço ainda não chegou ao 1.º nível.' : '') +
    '<br>Triângulos: dias com nível atingido (com os níveis de hoje) e um sinal (junto da média de 200, até 3%, ou a recuperar a de 50 depois de estar abaixo das três). O gráfico só ajuda a escolher o momento: não substitui o nível nem a espera de 72 horas.';
}
function fdSeccaoNiveis(x, A) {
  const N = A.niveis, R = A.risco;
  if (!N) return '';
  let h = '<div class="pq-sub" style="margin-top:14px;">Níveis de compra por fases</div>';
  const rv = R && R.vol != null ? 'volatilidade ' + fdP(R.vol) + '/ano (' + (FD_ESC[N.volatilidade] || '—') + ')' + (R.queda_max != null ? ' · maior queda a 5 anos ' + fdP(R.queda_max) : '') : 'volatilidade sem histórico de 18 meses (espaçamento médio)';
  if (!N.elegivel) return h + '<div class="q">' + esc(N.motivo || '') + ' · ' + rv + '</div>';
  const desc = A.desconto, max = Math.max(N.niveis[N.niveis.length - 1].desconto + 0.1, (desc || 0) + 0.05), pos = v => Math.min(100, Math.max(0, v / max * 100)).toFixed(1);
  h += '<div class="q">Qualidade ' + FD_ESC[N.qualidade] + ' · ' + rv + (N.ajuste ? ' · <b>ajustado à mão</b>: ' + esc(N.ajuste.razao) : '') + '</div>' +
    '<div class="fd-niv">' + N.niveis.map(n => '<i class="' + (n.atingido ? 'on' : '') + '" style="left:' + pos(n.desconto) + '%;" title="Nível ' + n.n + '"></i>').join('') +
    (desc != null && desc > 0 ? '<b style="left:' + pos(desc) + '%;" title="Preço actual"></b>' : '') + '</div>' +
    '<div class="q" style="display:flex;justify-content:space-between;"><span>valor justo</span><span>' + fdP(max) + ' abaixo</span></div>';
  h += N.niveis.map(n => '<div class="an-row"><span>Nível ' + n.n + ' · ' + fdP(n.desconto) + ' abaixo do valor justo<div class="q">' + fdNum(n.peso * 100, 0) + '% do capital destinado à empresa</div></span><b class="' + (n.atingido ? 'cx-pos' : '') + '">' + pqPx(n.preco, x.moeda) + (n.atingido ? ' · atingido' : '') + '</b></div>').join('');
  h += '<div class="q" style="margin-top:6px;">' + (N.proximo ? 'Próximo nível a ' + pqPx(N.proximo.preco, x.moeda) + ' (' + fdPs(N.distancia_proximo) + ' face ao preço).' : 'Todos os níveis atingidos.') +
    ' Cada compra continua a cumprir as 72 horas de espera e os limites de alocação. <button class="fd-glink" onclick="fdAjustarNiveis(\'' + esc(x.t) + '\')">Ajustar</button></div>';
  return h;
}
function fdAjustarNiveis(t) {
  const N = fdDados.empresas[t].avaliacao.niveis;
  const v = prompt('Níveis em % abaixo do valor justo, separados por vírgulas (vazio repõe a regra). Mínimo 30.', N.niveis.map(n => Math.round(n.desconto * 100)).join(', '));
  if (v == null) return;
  const descontos = v.split(',').map(s => parseFloat(s) / 100).filter(n => n > 0);
  const razao = descontos.length ? prompt('Razão do ajuste (fica registada):', N.ajuste ? N.ajuste.razao : '') : '';
  if (descontos.length && !razao) return;
  fetch('/api/investimentos/niveis/' + encodeURIComponent(t), {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({descontos, razao})})
    .then(r => r.json()).then(d => { if (d.erro) alert(d.erro); else location.reload(); });
}

// ── Radar qualidade x preco ──
let fdRadarVar = (() => { try { return localStorage.getItem('fdRadarVar') === 'B' ? 'B' : 'A'; } catch (_) { return 'A'; } })(), fdRadarChart = null;
// Duas vistas do radar (escolhidas a 2026-11-06): dispersao e matriz 3x3; a escolha fica no browser.
function fdRadarEscolha() {
  return '<div class="pq-chips" style="margin:0 0 10px;">' + [['A', 'Dispersão'], ['B', 'Matriz']].map(([k, n]) =>
    '<button class="' + (fdRadarVar === k ? 'on' : '') + '" onclick="fdRadarVar=\'' + k + '\';try{localStorage.setItem(\'fdRadarVar\',\'' + k + '\')}catch(_){};fdRender()">' + n + '</button>').join('') + '</div>';
}
function fdRadarDados() {
  const E = fdDados.empresas;
  return pqDados.linhas.filter(x => E[x.t] && E[x.t].avaliacao && E[x.t].avaliacao.qualidade.score != null && E[x.t].avaliacao.preco.valor != null)
    .map(x => { const A = E[x.t].avaliacao; return {t: x.t, nome: x.nome, tens: x.tens != null, q: A.qualidade.score, p: A.preco.valor, cat: A.preco.categoria, m: A.mudanca}; });
}
function fdMudancas(L) {
  const M = L.filter(r => r.m);
  const d0 = Object.values(fdDados.empresas).map(e => e.avaliacao && e.avaliacao.mudanca && e.avaliacao.mudanca.desde).filter(Boolean)[0];
  return '<div class="pq-sub" style="margin-top:14px;">O que mudou desde a semana passada</div>' + (M.length ? M.map(r => '<div class="an-row" role="button" tabindex="0" style="cursor:pointer;" onclick="fdAbrir(\'' + esc(r.t) + '\')"><span><b>' + esc(r.t) + '</b> ' + esc(r.nome) + '</span><span>' +
    (r.m.categoria_antes !== r.cat ? esc(r.m.categoria_antes || '—') + ' → <b>' + esc(r.cat) + '</b>' : esc(r.cat)) + (r.m.score_antes != null && r.m.score_antes !== r.q ? ' · qualidade ' + r.m.score_antes + ' → <b>' + r.q + '</b>' : '') + '</span></div>').join('')
    : '<div class="q">' + (d0 ? 'Sem mudanças de categoria nem de score.' : 'O registo começou hoje; as mudanças aparecem a partir da próxima semana.') + '</div>');
}
function fdRadar(el) {
  const L = fdRadarDados();
  if (fdRadarVar === 'B') return fdRadarMatriz(el, L);
  el.innerHTML = fdRadarEscolha() + '<div class="card fd-card fd-cmp"><div class="cx-head"><div class="card-title">Qualidade × preço</div><span>' + L.length + ' empresas · toca num ponto para abrir a ficha</span></div>' +
    '<div class="fd-chart fd-radar"><canvas id="fdRadarC" role="img" aria-label="Dispersão de qualidade face ao preço"></canvas></div>' +
    '<div class="cx-leg"><span><b style="background:var(--accent);border-radius:50%;"></b>Tens</span><span><b style="background:var(--text-4);border-radius:50%;"></b>Não tens</span><span><b style="background:var(--success-dim);width:14px;"></b>Qualidade ≥ 80 e barata</span></div>' +
    fdMudancas(L) + '</div>';
  if (fdRadarChart) fdRadarChart.destroy();
  const acc = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#C9A84C';
  const txt = getComputedStyle(document.documentElement).getPropertyValue('--text-2').trim() || '#555';
  const zona = {id: 'zona', beforeDatasetsDraw(c) {
    const {ctx, chartArea: a, scales: {x, y}} = c;
    ctx.save(); ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--success-dim').trim() || 'rgba(36,122,76,.12)';
    ctx.fillRect(x.getPixelForValue(0.5), a.top, a.right - x.getPixelForValue(0.5), y.getPixelForValue(80) - a.top); ctx.restore();
  }};
  const rotulos = {id: 'rot', afterDatasetsDraw(c) {
    const {ctx} = c; ctx.save(); ctx.font = '600 10.5px system-ui, sans-serif'; ctx.fillStyle = txt; ctx.textAlign = 'center';
    c.data.datasets.forEach((d, i) => c.getDatasetMeta(i).data.forEach((pt, j) => ctx.fillText(d.data[j].t, pt.x, pt.y - 8))); ctx.restore();
  }};
  const ds = (tens) => ({data: L.filter(r => r.tens === tens).map(r => ({x: r.p, y: r.q, t: r.t, cat: r.cat})), pointRadius: tens ? 6 : 4.5, pointHoverRadius: 7,
    backgroundColor: tens ? acc : 'rgba(143,140,131,0.55)', borderColor: tens ? acc : 'rgba(143,140,131,0.9)', label: tens ? 'Tens' : 'Não tens'});
  fdRadarChart = new Chart(document.getElementById('fdRadarC'), {type: 'scatter', data: {datasets: [ds(false), ds(true)]}, plugins: [zona, rotulos],
    options: {responsive: true, maintainAspectRatio: false, onClick: (e, els) => { if (els.length) { const p = fdRadarChart.data.datasets[els[0].datasetIndex].data[els[0].index]; fdAbrir(p.t); } },
      plugins: {legend: {display: false}, tooltip: {callbacks: {label: k => ' ' + k.raw.t + ': qualidade ' + k.raw.y + ', ' + k.raw.cat}}},
      scales: {x: {min: -2.2, max: 2.2, title: {display: true, text: 'muito cara  ←  preço  →  muito barata', font: {size: 11}}, ticks: {stepSize: 1, font: {size: 10}, callback: v => ({'-2': 'muito cara', '-1': 'cara', '0': 'neutra', '1': 'barata', '2': 'muito barata'})[v] ?? ''}},
        y: {min: Math.max(0, Math.floor(Math.min(...L.map(r => r.q)) / 10) * 10 - 5), max: 102, title: {display: true, text: 'qualidade', font: {size: 11}}, ticks: {font: {size: 10}}}}}});
}
function fdRadarMatriz(el, L) {
  const lin = [['alta', 'Qualidade alta (≥ 80)', r => r.q >= 80], ['media', 'Média (60-79)', r => r.q >= 60 && r.q < 80], ['baixa', 'Baixa (< 60)', r => r.q < 60]];
  const col = [['barata', 'Barata', r => r.p >= 0.5], ['neutra', 'Neutra', r => r.p > -0.5 && r.p < 0.5], ['cara', 'Cara', r => r.p <= -0.5]];
  el.innerHTML = fdRadarEscolha() + '<div class="card fd-card fd-cmp"><div class="cx-head"><div class="card-title">Qualidade × preço</div><span>' + L.length + ' empresas · toca numa para abrir a ficha</span></div>' +
    '<div class="fd-mx"><div></div>' + col.map(c => '<div class="fd-mx-h">' + c[1] + '</div>').join('') +
    lin.map(([lk, ln, lf]) => '<div class="fd-mx-l">' + ln + '</div>' + col.map(([ck, , cf]) => '<div class="fd-mx-c' + (lk === 'alta' && ck === 'barata' ? ' alvo' : '') + '">' +
      L.filter(r => lf(r) && cf(r)).sort((a, b) => b.p - a.p).map(r => '<button class="fd-mx-t' + (r.tens ? ' tens' : '') + '" onclick="fdAbrir(\'' + esc(r.t) + '\')" title="' + esc(r.nome) + ': qualidade ' + r.q + ', ' + esc(r.cat) + '">' + esc(r.t) + '</button>').join('') + '</div>').join('')).join('') +
    '</div><div class="cx-leg" style="margin-top:8px;"><span><b style="background:var(--accent);"></b>Tens</span><span><b style="background:var(--success-dim);width:14px;"></b>Qualidade alta e barata</span></div>' + fdMudancas(L) + '</div>';
}
