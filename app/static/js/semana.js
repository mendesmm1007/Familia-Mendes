// Pesquisa · Empresas: cartao "Esta semana", mapa de calor (vista Mapa) e lista "A analisar".
// Dados de /api/investimentos/semana, /mapa e /a-analisar. Depende de investir.js e fundamentais.js.
let smDados = null, smPedido = null, mpDados = null, mpPedido = null, mpPer = '1m', aaDados = null, aaAberto = false;
let mpVar = (() => { try { return localStorage.getItem('mpVar') === 'B' ? 'B' : 'A'; } catch (_) { return 'A'; } })();
const smData = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) : '';
const smMarca = m => m === 'tenho' ? ' <span class="rs-m tenho">Tenho</span>' : m === 'acompanho' ? ' <span class="rs-m acomp">Acompanho</span>' : '';
const SM_MOV = {reforcou: ['reforçou', 'cx-pos'], nova: ['abriu posição', 'cx-pos'], reduziu: ['reduziu', 'cx-neg'], saiu: ['saiu', 'cx-neg']};

// ── Esta semana ──
function smRender() {
  const el = document.getElementById('smSem');
  if (!el) return;
  if (!smDados) {
    if (!smPedido) smPedido = fetch('/api/investimentos/semana').then(r => r.ok ? r.json() : null).then(d => { smDados = d || {erro: true}; smRender(); }).catch(() => { smDados = {erro: true}; smRender(); });
    el.innerHTML = '';
    return;
  }
  if (smDados.erro) { el.innerHTML = ''; return; }
  const D = smDados, blocos = [];
  if (D.leitura && D.leitura.resumo) blocos.push(['Leitura da semana', '<div class="rd-txt">' + esc(D.leitura.resumo) + '</div><div class="q">Rotina semanal · ' + p2data(D.leitura.data || D.desde) + ' · leitura automática, por rever</div>']);
  if (D.divulgados.length) blocos.push(['Resultados divulgados', D.divulgados.slice(0, 6).map(r => '<div class="an-row sm-l" role="button" tabindex="0" onclick="rsAbrir(\'' + esc(r.ticker) + '\')"><span><b>' + esc(r.ticker) + '</b>' + smMarca(r.marca) + ' <span class="q">' + smData(r.data) + '</span></span>' +
    (r.surpresa_eps != null ? '<b class="' + (r.surpresa_eps >= 0 ? 'cx-pos' : 'cx-neg') + '">EPS ' + fdPs(r.surpresa_eps) + '</b>' : '<span class="q">sem estimativa</span>') + '</div>').join('')]);
  if (D.proximos.length) blocos.push(['Próximos 7 dias', D.proximos.map(e => '<div class="an-row"><span><span class="q">' + smData(e.data) + '</span> ' + esc(e.titulo) + smMarca(e.marca) + (e.estimada ? ' <span class="q">(estimada)</span>' : '') + '</span><span class="rd-pill ' + (e.tipo === 'resultados' ? 'rd-avi' : 'rd-cin') + '">' + (e.tipo === 'resultados' ? 'resultados' : 'macro') + '</span></div>').join('')]);
  if (D.mudancas.length) blocos.push(['Mudanças de preço ou qualidade', D.mudancas.slice(0, 6).map(m => '<div class="an-row"><span><b>' + esc(m.ticker) + '</b>' + smMarca(m.marca) + '</span><span>' + (m.de !== m.para ? esc(m.de || '—') + ' → <b>' + esc(m.para || '—') + '</b>' : '') + (m.score_de !== m.score_para ? ' · qualidade ' + m.score_de + ' → <b>' + m.score_para + '</b>' : '') + '</span></div>').join('')]);
  if (D.gestores.length) blocos.push(['Gestores nas tuas empresas', D.gestores.slice(0, 5).map(g => '<div class="an-row"><span><b>' + esc(g.ticker) + '</b> ' + esc(g.gestor) + ' <span class="q">dados de ' + p2data(g.data) + '</span></span><b class="' + (SM_MOV[g.movimento] || ['', ''])[1] + '">' + (SM_MOV[g.movimento] || [esc(g.movimento)])[0] + '</b></div>').join('')]);
  if (D.insiders.length) blocos.push(['Compras de administradores', D.insiders.map(i => '<div class="an-row"><span><b>' + esc(i.ticker) + '</b>' + smMarca(i.marca) + '</span><b class="cx-pos">' + i.compras.n + (i.compras.n === 1 ? ' compra' : ' compras') + '</b></div>').join('')]);
  el.innerHTML = '<div class="card sm-card"><div class="cx-head"><div class="card-title">Esta semana</div><span>' + smData(D.desde) + ' a ' + smData(D.ate) + ' · factos, não sinais de compra ou venda</span></div>' +
    (blocos.length ? '<div class="sm-g">' + blocos.map(([t, h]) => '<div><div class="pq-sub">' + t + '</div>' + h + '</div>').join('') + '</div>' : '<div class="q">Sem novidades nas empresas do universo esta semana.</div>') + '</div>';
}

// ── Mapa de calor (vista Mapa) ──
const mpClaro = v => v == null || Math.abs(v) < 6;
function mpCor(v) {
  if (v == null) return 'var(--bg-tertiary)';
  const a = Math.min(1, Math.abs(v) / 15) * 0.85 + 0.12;
  return v >= 0 ? 'rgba(36,122,76,' + a.toFixed(2) + ')' : 'rgba(180,35,24,' + a.toFixed(2) + ')';
}
function fdMapa(el) {
  if (!mpDados) {
    el.innerHTML = '<div class="card pq-vazio">A ler as cotações…</div>';
    if (!mpPedido) mpPedido = fetch('/api/investimentos/mapa').then(r => r.ok ? r.json() : Promise.reject()).then(d => { mpDados = d; fdRender(); }).catch(() => { el.innerHTML = '<div class="card pq-vazio">Não foi possível ler as cotações.</div>'; }).finally(() => { mpPedido = null; });
    return;
  }
  const P = mpDados.periodos, I = mpDados.itens, grupos = [...new Set(I.map(i => i.grupo))];
  const txt = v => v == null ? '—' : (v > 0 ? '+' : '') + v.toLocaleString('pt-PT', {maximumFractionDigits: 1}) + '%';
  const cab = '<div class="mp-cab"><div class="pq-chips">' + Object.entries(P).map(([k, n]) => '<button class="' + (mpPer === k ? 'on' : '') + '" onclick="mpPer=\'' + k + '\';fdRender()">' + n + '</button>').join('') + '</div>' +
    '<div class="pq-chips">' + [['A', 'Por peso'], ['B', 'Grelha']].map(([k, n]) => '<button class="' + (mpVar === k ? 'on' : '') + '" onclick="mpVar=\'' + k + '\';try{localStorage.setItem(\'mpVar\',\'' + k + '\')}catch(_){};fdRender()">' + n + '</button>').join('') + '</div></div>';
  const media = g => { const v = I.filter(i => i.grupo === g && i.var[mpPer] != null); return v.length ? v.reduce((s, i) => s + i.var[mpPer], 0) / v.length : null; };
  let corpo;
  if (mpVar === 'A') {
    // Blocos com area proporcional ao peso na carteira; as que nao tens ficam com o tamanho minimo.
    corpo = grupos.map(g => {
      const L = I.filter(i => i.grupo === g).sort((a, b) => b.peso - a.peso || (a.ticker < b.ticker ? -1 : 1));
      return '<div class="mp-g"><div class="mp-gt">' + esc(g) + ' <span class="q">' + txt(media(g)) + ' em média</span></div><div class="mp-tm">' +
        L.map(i => '<button class="mp-b' + (i.peso > 0 ? ' tenho' : '') + (mpClaro(i.var[mpPer]) ? ' claro' : '') + '" style="flex-grow:' + Math.max(1, i.peso * 1.5).toFixed(1) + ';flex-basis:' + (64 + i.peso * 9).toFixed(0) + 'px;background:' + mpCor(i.var[mpPer]) + ';" onclick="mpAbrir(\'' + esc(i.ticker) + '\')" title="' + esc(i.nome) + (i.peso ? ' · ' + i.peso.toLocaleString('pt-PT') + '% da carteira' : '') + '">' +
          '<b>' + esc(i.ticker) + '</b><span>' + txt(i.var[mpPer]) + '</span>' + (i.peso > 0 ? '<small>' + i.peso.toLocaleString('pt-PT') + '%</small>' : '') + '</button>').join('') + '</div></div>';
    }).join('');
  } else {
    corpo = grupos.map(g => '<div class="mp-g"><div class="mp-gt">' + esc(g) + ' <span class="q">' + txt(media(g)) + ' em média</span></div><div class="mp-gr">' +
      I.filter(i => i.grupo === g).sort((a, b) => (b.var[mpPer] ?? -999) - (a.var[mpPer] ?? -999)).map(i => '<button class="mp-c' + (i.peso > 0 ? ' tenho' : '') + (mpClaro(i.var[mpPer]) ? ' claro' : '') + '" style="background:' + mpCor(i.var[mpPer]) + ';" onclick="mpAbrir(\'' + esc(i.ticker) + '\')" title="' + esc(i.nome) + '"><b>' + esc(i.ticker) + '</b><span>' + txt(i.var[mpPer]) + '</span></button>').join('') + '</div></div>').join('');
  }
  el.innerHTML = cab + '<div class="card fd-card fd-cmp"><div class="cx-head"><div class="card-title">Mapa de calor · ' + P[mpPer] + '</div><span>' + (mpVar === 'A' ? 'tamanho pelo peso na carteira; contorno = tens' : 'ordenadas pela variação; contorno = tens') + '</span></div>' + corpo +
    '<div class="cx-leg" style="margin-top:8px;"><span><b style="background:' + mpCor(-15) + ';width:14px;"></b>−15% ou menos</span><span><b style="background:' + mpCor(0) + ';width:14px;"></b>0%</span><span><b style="background:' + mpCor(15) + ';width:14px;"></b>+15% ou mais</span><span>sem vista intradiária</span></div></div>';
}
function mpAbrir(t) { if (pqDados && pqDados.linhas.find(x => x.t === t)) fdAbrir(t); }

// ── A analisar ──
function aaCarregar() { return fetch('/api/investimentos/a-analisar').then(r => r.ok ? r.json() : {pedidos: []}).then(d => { aaDados = d.pedidos || []; aaRender(); }).catch(() => { aaDados = []; aaRender(); }); }
const AA_EST = {pendente: ['À espera da rotina', 'rd-cin'], lido: ['Lido pela rotina', 'rd-neu'], aprovado: ['No universo', 'rd-pos'], recusado: ['Recusado', 'rd-neg']};
function aaRender() {
  const el = document.getElementById('aaSec');
  if (!el) return;
  if (aaDados == null) { el.innerHTML = ''; aaCarregar(); return; }
  const L = aaDados.filter(p => p.estado !== 'recusado');
  const form = '<form class="aa-f" onsubmit="aaPedir(event)"><input id="aaT" placeholder="Ticker (ex.: ADP, RMS.PA)" aria-label="Ticker" autocomplete="off" required>' +
    '<input id="aaM" placeholder="Porquê, numa frase" aria-label="Motivo" required maxlength="300"><button class="btn btn-primary btn-sm" type="submit">Pedir estudo</button></form><div class="q" id="aaMsg"></div>';
  const fmt = (v, p) => v == null ? '—' : p ? fdP(v) : fdX(v);
  el.innerHTML = '<div class="card aa-card"><div class="cx-head"><div class="card-title">A analisar</div><span>empresas fora do universo · ' + L.length + '</span>' +
    '<button class="btn btn-secondary btn-sm" onclick="aaAberto=!aaAberto;aaRender()">' + (aaAberto ? 'Fechar' : 'Pedir estudo de uma empresa') + '</button></div>' + (aaAberto ? form : '') +
    L.map(p => {
      const N = p.numeros, Li = p.leitura, E = AA_EST[p.estado] || ['', 'rd-cin'];
      return '<div class="aa-p"><div class="h"><b>' + esc(p.ticker) + '</b> <span>' + esc(p.nome || '') + '</span> <span class="q">' + esc(p.industria || p.sector || '') + (p.pais ? ' · ' + esc(p.pais) : '') + ' · pedido a ' + p2data(p.pedido_em) + '</span><span class="rd-pill ' + E[1] + '">' + E[0] + '</span></div>' +
        '<div class="q">Motivo: ' + esc(p.motivo) + '</div>' + (p.erro ? '<div class="cx-alert dash">' + esc(p.erro) + '</div>' : '') +
        (N ? '<div class="aa-n"><span>Qualidade <b>' + (N.score ?? '—') + '</b></span><span>Preço <b>' + esc(N.categoria || '—') + '</b></span><span>P/L <b>' + fmt(N.pl) + '</b></span><span>P/FCL <b>' + fmt(N.p_fcf) + '</b></span><span>ROIC <b>' + fmt(N.roic, 1) + '</b></span><span>Receita/ano <b>' + fmt(N.cagr_receita, 1) + '</b></span><span>Cresc. exigido <b>' + fmt(N.g_exigido, 1) + '</b></span></div><div class="q">Números do Yahoo a ' + p2data(N.data) + '; o preço usa só a mediana própria (sem valor justo nem sector).</div>' : '') +
        (Li ? '<div class="aa-l">' + (Li.resumo ? '<div class="rd-txt">' + esc(Li.resumo) + '</div>' : '') + (Li.encaixe_plano ? '<div class="rd-txt"><b>Encaixe no plano:</b> ' + esc(Li.encaixe_plano) + '</div>' : '') +
          (Li.riscos && Li.riscos.length ? '<div class="rd-txt"><b>Riscos:</b> ' + Li.riscos.map(esc).join('; ') + '</div>' : '') + '<div class="q">Rotina · ' + p2data(Li.data) + ' · leitura automática, por rever' + (Li.fontes && Li.fontes.length ? ' · ' + Li.fontes.map(f => pqLink(f.titulo, f.url)).join(' · ') : '') + '</div></div>' : '') +
        (p.estado === 'aprovado' ? '' : '<div class="aa-a"><button class="btn btn-primary btn-sm" onclick="aaDecidir(\'' + esc(p.ticker) + '\',\'aprovar\')">Juntar ao universo</button><button class="btn btn-secondary btn-sm" onclick="aaDecidir(\'' + esc(p.ticker) + '\',\'recusar\')">Recusar</button></div>') + '</div>';
    }).join('') + (L.length ? '<div class="q" style="margin-top:6px;">Juntar ao universo não é comprar: a empresa passa a ter números, resultados e contexto; a ficha com valor justo continua a vir da análise que enviares.</div>' : '') + '</div>';
}
function aaPedir(ev) {
  ev.preventDefault();
  const t = document.getElementById('aaT').value.trim(), m = document.getElementById('aaM').value.trim(), msg = document.getElementById('aaMsg');
  msg.textContent = 'A ler os números de ' + t.toUpperCase() + '…';
  fetch('/api/investimentos/a-analisar', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ticker: t, motivo: m})})
    .then(r => r.json()).then(d => { if (d.erro) { msg.textContent = d.erro; return; } aaAberto = false; aaCarregar(); })
    .catch(e => { msg.textContent = 'Não foi possível pedir: ' + e.message; });
}
function aaDecidir(t, accao) {
  if (accao === 'aprovar' && !confirm('Juntar ' + t + ' ao universo de pesquisa?')) return;
  fetch('/api/investimentos/a-analisar/' + encodeURIComponent(t), {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({accao})})
    .then(r => r.json()).then(d => { if (d.erro) throw new Error(d.erro); if (accao === 'aprovar') location.reload(); else aaCarregar(); })
    .catch(e => alert('Não foi possível: ' + e.message));
}
function aaPedirDaPesquisa(t) { aaAberto = true; aaRender(); const i = document.getElementById('aaT'); if (i) { i.value = t; document.getElementById('aaM').focus(); i.scrollIntoView({block: 'center'}); } }
