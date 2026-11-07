// Investimentos: Raio-X da carteira (score de 4 eixos, exposicao, pontos a melhorar, simulacao "e se eu comprar X")
// e revisao de posicoes (5 regras de venda). Dados de /api/investimentos/raiox. Os calculos (RaioX.*) sao puros.
(function (raiz) {
  const SECTORES = {technology: 'Tecnologia', communication_services: 'Comunicações', consumer_cyclical: 'Consumo cíclico', consumer_defensive: 'Consumo defensivo',
    financial_services: 'Financeiro', healthcare: 'Saúde', industrials: 'Industrial', energy: 'Energia', utilities: 'Utilities', realestate: 'Imobiliário', basic_materials: 'Materiais'};
  const lin = (v, ok, zero) => v <= ok ? 1 : Math.max(0, 1 - (v - ok) / (zero - ok));

  // Exposicao por sector e regiao, ponderada pelo valor de cada posicao (% da carteira investida).
  function exposicao(pos) {
    const T = pos.reduce((s, p) => s + p.valor, 0), sec = {}, reg = {};
    for (const p of pos) {
      const w = p.valor / T, P = p.perfil;
      if (!P) { sec.sem = (sec.sem || 0) + w * 100; reg.Outros = (reg.Outros || 0) + w * 100; continue; }
      const ts = Object.values(P.sectores).reduce((s, v) => s + v, 0) || 100, tr = Object.values(P.regioes).reduce((s, v) => s + v, 0) || 100;
      for (const [k, v] of Object.entries(P.sectores)) sec[k] = (sec[k] || 0) + w * v / ts * 100;
      if (!Object.keys(P.sectores).length) sec.sem = (sec.sem || 0) + w * 100;
      for (const [k, v] of Object.entries(P.regioes)) reg[k] = (reg[k] || 0) + w * v / tr * 100;
    }
    const ord = o => Object.entries(o).filter(([, v]) => v >= 0.05).sort((a, b) => b[1] - a[1]);
    return {sectores: ord(sec), regioes: ord(reg)};
  }

  // Limites do plano: empresas por transparencia, tecnologia, temas, nucleo e numero de individuais.
  function limites(pos, D) {
    const T = pos.reduce((s, p) => s + p.valor, 0), L = D.limites, emp = {};
    for (const p of pos) {
      const w = p.valor / T * 100;
      if (p.grupo === 'individual') { const e = D.empresa_xtb[p.ticker] || p.radar; emp[e] = (emp[e] || 0) + w; }
      for (const [e, pct] of Object.entries(D.pesos_etf[p.ticker] || {})) emp[e] = (emp[e] || 0) + w * pct / 100;
    }
    const empresas = Object.entries(emp).sort((a, b) => b[1] - a[1]);
    const tech = pos.reduce((s, p) => s + p.valor / T * 100 * p.tech, 0);
    const temas = Object.values(L.temas || {}).map(t => ({nome: t.nome, pct: pos.filter(p => t.ativos.includes(p.ticker) || t.ativos.includes(p.radar + '.US')).reduce((s, p) => s + p.valor / T * 100, 0)}));
    const nucleo = pos.filter(p => p.grupo === 'nucleo').reduce((s, p) => s + p.valor / T * 100, 0);
    const individuais = pos.filter(p => p.grupo === 'individual').length;
    return {empresas, tech, temas, nucleo, individuais, max_empresa: empresas.length ? empresas[0] : null};
  }

  function eixos(pos, D, U) {
    const L = D.limites, li = limites(pos, D), ex = exposicao(pos);
    const regras = [
      {nome: 'Empresas individuais', v: li.individuais, lim: L.max_empresas, s: lin(li.individuais, L.max_empresas, L.max_empresas * 1.5), fmt: v => String(v)},
      {nome: 'Maior empresa (com ETF)', v: li.max_empresa ? li.max_empresa[1] : 0, lim: L.max_por_empresa_pct, s: lin(li.max_empresa ? li.max_empresa[1] : 0, L.max_por_empresa_pct, L.max_por_empresa_pct * 1.5), extra: li.max_empresa ? li.max_empresa[0] : ''},
      {nome: 'Tecnologia', v: li.tech, lim: L.tecnologia_max_pct, s: lin(li.tech, L.tecnologia_max_pct, L.tecnologia_max_pct * 1.5)},
      ...li.temas.map(t => ({nome: 'Tema: ' + t.nome, v: t.pct, lim: L.max_por_tema_pct, s: lin(t.pct, L.max_por_tema_pct, L.max_por_tema_pct * 1.5)})),
      {nome: 'Núcleo', v: li.nucleo, lim: L.nucleo_max_pct, s: lin(li.nucleo, L.nucleo_max_pct, L.nucleo_max_pct * 1.5)},
    ];
    const pLim = regras.reduce((s, r) => s + r.s, 0) / regras.length * 25;
    const maior = ex.sectores.filter(([k]) => k !== 'sem')[0] || ['—', 0];
    const pSec = lin(maior[1], 35, 70) * 25;
    const ind = pos.filter(p => p.grupo === 'individual').map(p => ({p, u: U[p.radar]})).filter(x => x.u);
    const pond = (f) => { const ok = ind.filter(x => f(x.u) != null), w = ok.reduce((s, x) => s + x.p.valor, 0); return w ? ok.reduce((s, x) => s + f(x.u) * x.p.valor, 0) / w : null; };
    const qMed = pond(u => u.score), pMed = pond(u => u.preco_valor);
    const pQ = qMed == null ? null : qMed / 100 * 25, pP = pMed == null ? null : (pMed + 2) / 4 * 25;
    const partes = [pLim, pSec, pQ, pP].filter(v => v != null);
    return {
      total: Math.round(partes.reduce((s, v) => s + v, 0) / (partes.length * 25) * 100),
      limites: {pontos: pLim, regras}, sector: {pontos: pSec, maior}, qualidade: {pontos: pQ, media: qMed}, preco: {pontos: pP, media: pMed},
      exposicao: ex, li, individuais_valor: ind.reduce((s, x) => s + x.p.valor, 0),
    };
  }

  // Junta "valor" euros da empresa t do universo a carteira (reforco se ja existe).
  function simular(D, t, valor) {
    const pos = D.posicoes.map(p => ({...p}));
    const ja = pos.find(p => p.radar === t && p.grupo === 'individual');
    if (ja) ja.valor += valor;
    else {
      const u = D.universo.find(x => x.t === t);
      pos.push({ticker: t + '.US', radar: t, nome: u ? u.nome : t, grupo: 'individual', valor, tech: u && u.tech ? 1 : 0, perfil: u ? u.perfil : null});
    }
    return pos;
  }

  function pontosMelhorar(e, D, U) {
    const L = D.limites, li = e.li, out = [];
    const f = v => v.toFixed(1).replace('.', ',') + '%';
    if (li.tech > L.tecnologia_max_pct) out.push(['viola', 'Tecnologia em ' + f(li.tech) + ' (máx. ' + L.tecnologia_max_pct + '%): o próximo aporte vai só para empresas fora da tecnologia.']);
    li.temas.filter(t => t.pct > L.max_por_tema_pct).forEach(t => out.push(['viola', 'Tema ' + t.nome + ' em ' + f(t.pct) + ' (máx. ' + L.max_por_tema_pct + '%): não recebe aportes.']));
    li.empresas.filter(([, v]) => v > L.max_por_empresa_pct).forEach(([n, v]) => out.push(['viola', n + ' em ' + f(v) + ' contando os ETF (máx. ' + L.max_por_empresa_pct + '%): não recebe aportes; corrige-se com aportes noutras.']));
    if (li.nucleo > L.nucleo_max_pct) out.push(['aviso', 'Núcleo em ' + f(li.nucleo) + ' (máx. ' + L.nucleo_max_pct + '%): fase 1, os aportes vão 100% para acções individuais.']);
    if (e.sector.maior[1] > 35) out.push(['aviso', 'Sector ' + (SECTORES[e.sector.maior[0]] || e.sector.maior[0]) + ' com ' + f(e.sector.maior[1]) + ' da carteira: concentração sectorial.']);
    const livres = L.max_empresas - li.individuais;
    if (livres > 0) out.push(['ok', livres + (livres === 1 ? ' lugar livre' : ' lugares livres') + ' em ' + L.max_empresas + ' empresas individuais.']);
    const techAcima = li.tech > L.tecnologia_max_pct;
    const cand = Object.values(U).filter(u => u.desconto != null && u.desconto >= 0.30 && (u.score || 0) >= 70 && !(techAcima && u.tech) && !D.posicoes.some(p => p.radar === u.t && p.grupo === 'individual'))
      .sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 3);
    out.push(cand.length ? ['ok', 'Na zona de compra e dentro das regras: ' + cand.map(u => u.t + ' (qualidade ' + u.score + ')').join(', ') + '. Confirma a ficha antes de decidir.']
      : ['aviso', 'Nenhuma empresa do universo está na zona de compra e dentro das regras: o aporte fica em liquidez na XTB.']);
    return out;
  }

  raiz.RaioX = {exposicao, limites, eixos, simular, pontosMelhorar, SECTORES};
})(typeof window !== 'undefined' ? window : globalThis);

// ── Interface ──
let RX = null, rxPedido = null, rxSimT = null, rxSimV = null;
function rxCarregar() {
  if (RX) return Promise.resolve(RX);
  return rxPedido ??= fetch('/api/investimentos/raiox').then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))).then(d => (RX = d)).finally(() => { rxPedido = null; });
}
const rxE = v => Math.round(v || 0).toLocaleString('pt-PT') + ' €';
const rxP = v => v == null ? '—' : v.toLocaleString('pt-PT', {minimumFractionDigits: 1, maximumFractionDigits: 1}) + '%';
const rxPts = v => v == null ? '—' : v.toLocaleString('pt-PT', {maximumFractionDigits: 1});
const rxU = () => Object.fromEntries(RX.universo.map(u => [u.t, u]));

function rxRender(id) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!RX) {
    el.innerHTML = '<div class="card" style="padding:18px 20px;color:var(--text-4);font-size:12.5px;">A preparar o raio-X…</div>';
    rxCarregar().then(() => rxRender(id), e => errorState(id, e, () => rxRender(id), 'Não foi possível preparar o raio-X'));
    return;
  }
  if (RX.vazio) { el.innerHTML = ''; return; }
  const U = rxU(), E = RaioX.eixos(RX.posicoes, RX, U);
  const barra = (nome, pts, sub) => '<div class="rx-eixo"><div class="h"><span>' + nome + '</span><b>' + (pts == null ? '—' : rxPts(pts) + '/25') + '</b></div><div class="fd-br"><i style="width:' + (pts == null ? 0 : pts / 25 * 100) + '%;"></i></div><div class="cx-sub">' + sub + '</div></div>';
  const lista = (L, nomes) => L.slice(0, 7).map(([k, v]) => '<div class="pq-reg"><span>' + esc(nomes ? (nomes[k] || (k === 'sem' ? 'Sem dados' : k)) : k) + '</span><span class="br"><i style="width:' + Math.min(100, v) + '%;"></i></span><span class="num">' + rxP(v) + '</span></div>').join('');
  const PM = RaioX.pontosMelhorar(E, RX, U);
  const ic = {ok: '✓', viola: '✕', aviso: '!'};
  let h = '<div class="card cx-sec rx" id="rxSec"><div class="cx-head"><div class="card-title">Raio-X da carteira</div><span>' + rxE(RX.total) + ' investidos · ' + RX.posicoes.length + ' posições</span>' +
    '<button class="btn btn-secondary btn-sm rx-noprint" onclick="rxImprimir()">Exportar PDF</button></div>' +
    '<div class="rx-top"><div class="rx-score"><div class="cx-lbl">Score</div><div class="v ' + (E.total >= 70 ? 'cx-pos' : E.total < 50 ? 'cx-neg' : '') + '">' + E.total + '<small>/100</small></div><div class="cx-sub">face ao plano de investimento</div></div><div class="rx-eixos">' +
    barra('Limites do plano', E.limites.pontos, E.limites.regras.filter(r => r.v > r.lim).length + ' de ' + E.limites.regras.length + ' regras acima do limite') +
    barra('Concentração sectorial', E.sector.pontos, 'maior sector: ' + esc(RaioX.SECTORES[E.sector.maior[0]] || E.sector.maior[0]) + ' ' + rxP(E.sector.maior[1])) +
    barra('Qualidade', E.qualidade.pontos, E.qualidade.media == null ? 'sem score' : 'média ' + Math.round(E.qualidade.media) + '/100 nas individuais (' + rxP(E.individuais_valor / RX.total * 100) + ' da carteira)') +
    barra('Preço', E.preco.pontos, E.preco.media == null ? 'sem categoria' : 'média ' + (E.preco.media > 0 ? '+' : '') + E.preco.media.toFixed(1).replace('.', ',') + ' (−2 muito cara a +2 muito barata)') + '</div></div>';
  h += '<div class="rx-grid"><div><div class="pq-sub">Limites do plano</div>' + E.limites.regras.map(r => '<div class="an-row"><span>' + esc(r.nome) + (r.extra ? ' <span class="q">' + esc(r.extra) + '</span>' : '') + '</span><b class="' + (r.v > r.lim ? 'cx-neg' : '') + '">' + (r.fmt ? r.fmt(r.v) : rxP(r.v)) + ' <span class="q">máx. ' + r.lim + (r.fmt ? '' : '%') + '</span></b></div>').join('') + '</div>' +
    '<div><div class="pq-sub">Sector</div>' + lista(E.exposicao.sectores, RaioX.SECTORES) + '<div class="pq-sub" style="margin-top:12px;">Região (≈ moeda dos activos)</div>' + lista(E.exposicao.regioes) +
    '<div class="q" style="margin-top:4px;">Sectores do Yahoo; regiões das acções pelo país da empresa e dos ETF pela composição aproximada do índice (a rever na revisão anual).</div></div></div>';
  h += '<div class="pq-sub" style="margin-top:16px;">Pontos a melhorar</div>' + PM.map(([e, t]) => '<div class="pl-ck"><span class="ic ' + e + '">' + ic[e] + '</span><span>' + esc(t) + '</span></div>').join('');
  // Simulacao
  if (rxSimV == null) rxSimV = RX.proximo_aporte;
  const opts = RX.universo.slice().sort((a, b) => a.t < b.t ? -1 : 1).map(u => '<option value="' + esc(u.t) + '"' + (u.t === rxSimT ? ' selected' : '') + '>' + esc(u.t + ' · ' + u.nome) + '</option>').join('');
  h += '<div class="rx-sim rx-noprint"><div class="pq-sub">E se eu comprar…</div><div class="rx-sim-f"><select id="rxSimT" aria-label="Empresa" onchange="rxSimT=this.value;rxSimular()"><option value="">Escolhe a empresa</option>' + opts + '</select>' +
    '<label class="rx-val"><input id="rxSimV" type="number" min="0" step="100" inputmode="decimal" value="' + rxSimV + '" aria-label="Valor em euros" oninput="rxSimV=Number(this.value)||0;rxSimular()"><span>€</span></label></div><div id="rxSimR"></div></div></div>';
  el.innerHTML = h;
  if (rxSimT) rxSimular();
}
function rxSimular() {
  const el = document.getElementById('rxSimR');
  if (!el) return;
  if (!rxSimT || !(rxSimV > 0)) { el.innerHTML = '<div class="q">Escolhe uma empresa do universo e o valor (por defeito, o próximo aporte de ' + rxE(RX.proximo_aporte) + ').</div>'; return; }
  const U = rxU(), u = U[rxSimT], A = RaioX.eixos(RX.posicoes, RX, U), pos = RaioX.simular(RX, rxSimT, rxSimV), B = RaioX.eixos(pos, RX, U);
  const linha = (n, a, b, fmt, pior) => { const d = b - a; return '<tr><td>' + n + '</td><td class="r">' + fmt(a) + '</td><td class="r"><b class="' + (Math.abs(d) < 0.05 ? '' : (pior(d) ? 'cx-neg' : 'cx-pos')) + '">' + fmt(b) + '</b></td></tr>'; };
  const pts = v => v == null ? '—' : rxPts(v), sobe = d => d > 0, desce = d => d < 0;
  const L = RX.limites, viol = B.limites.regras.filter(r => r.v > r.lim).map(r => r.nome + ' ' + (r.fmt ? r.fmt(r.v) : rxP(r.v))), antes = new Set(A.limites.regras.filter(r => r.v > r.lim).map(r => r.nome));
  const novos = B.limites.regras.filter(r => r.v > r.lim && !antes.has(r.nome));
  const zona = u && u.desconto != null ? (u.desconto >= 0.30 ? ['ok', 'Na zona de compra (' + rxP(u.desconto * 100) + ' abaixo do valor justo).'] : ['viola', 'Fora da zona de compra: ' + rxP(Math.abs(u.desconto * 100)) + (u.desconto >= 0 ? ' abaixo' : ' acima') + ' do valor justo; o plano pede pelo menos 30%.']) : ['aviso', 'Sem valor justo: o plano não compra sem ficha.'];
  const tech = A.li.tech > L.tecnologia_max_pct && u && u.tech ? ['viola', 'É tecnologia e a tecnologia já está acima de ' + L.tecnologia_max_pct + '%: o plano só aceita empresas fora da tecnologia.'] : null;
  el.innerHTML = '<div class="cx-wrap"><table class="cx-table" style="min-width:320px;"><thead><tr><th></th><th class="r">Antes</th><th class="r">Depois</th></tr></thead><tbody>' +
    linha('Score', A.total, B.total, v => String(v), desce) + linha('Limites do plano', A.limites.pontos, B.limites.pontos, pts, desce) + linha('Concentração sectorial', A.sector.pontos, B.sector.pontos, pts, desce) +
    linha('Qualidade', A.qualidade.pontos ?? 0, B.qualidade.pontos ?? 0, pts, desce) + linha('Preço', A.preco.pontos ?? 0, B.preco.pontos ?? 0, pts, desce) +
    linha('Tecnologia', A.li.tech, B.li.tech, rxP, sobe) + linha('Maior empresa (com ETF)', A.li.max_empresa ? A.li.max_empresa[1] : 0, B.li.max_empresa ? B.li.max_empresa[1] : 0, rxP, sobe) +
    linha('Empresas individuais', A.li.individuais, B.li.individuais, v => String(v), d => B.li.individuais > L.max_empresas) + '</tbody></table></div>' +
    [zona, tech, novos.length ? ['viola', 'Passa limites do plano: ' + novos.map(r => r.nome).join(', ') + '.'] : viol.length ? ['aviso', 'Continua acima de: ' + viol.join(', ') + ' (já estava antes).'] : ['ok', 'Dentro de todos os limites do plano.']]
      .filter(Boolean).map(([e, t]) => '<div class="pl-ck"><span class="ic ' + e + '">' + ({ok: '✓', viola: '✕', aviso: '!'})[e] + '</span><span>' + esc(t) + '</span></div>').join('') +
    '<a class="btn btn-primary btn-sm" style="margin-top:10px;" href="/investimentos?tab=plano&decidir=' + encodeURIComponent(rxSimT) + '#p2Diario">Registar decisão no diário</a>';
}
function rxImprimir() {
  document.body.classList.add('print-rx');
  const fim = () => { document.body.classList.remove('print-rx'); window.removeEventListener('afterprint', fim); };
  window.addEventListener('afterprint', fim);
  window.print();
}

// ── Revisao de posicoes (aba Plano) ──
const RV_EST = {ok: ['✓', 'ok'], atencao: ['!', 'aviso'], aplica: ['✕', 'viola'], pergunta: ['?', 'manual']};
const RV_RES = {Manter: 'rd-pos', 'Atenção': 'rd-neu', Rever: 'rd-neg'};
function rvRender(id) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!RX) { el.innerHTML = '<div class="card" style="padding:18px 20px;color:var(--text-4);font-size:12.5px;">A preparar a revisão de posições…</div>'; rxCarregar().then(() => rvRender(id), () => { el.innerHTML = ''; }); return; }
  const R = RX.revisao || [];
  if (!R.length) { el.innerHTML = ''; return; }
  const cab = '<div class="cx-head"><div class="card-title">Revisão de posições · 5 regras de venda</div><span>decide-se na revisão anual (Nov-Dez); se nenhuma regra se aplicar, não fazer nada</span></div>';
  const ic = r => '<span class="ic ' + RV_EST[r.estado][1] + '" title="' + esc(r.texto) + '">' + RV_EST[r.estado][0] + '</span>';
  const corpo = '<div class="cx-wrap"><table class="cx-table rv-t" style="min-width:560px;"><thead><tr><th>Posição</th>' + R[0].regras.map(r => '<th class="c">' + r.n + '. ' + esc(r.nome) + '</th>').join('') + '<th class="r">Resultado</th></tr></thead><tbody>' +
      R.map((p, i) => '<tr class="rv-l" onclick="rvAbrir(' + i + ')" tabindex="0" onkeydown="if(event.key===\'Enter\')rvAbrir(' + i + ')"><td><b>' + esc(p.ticker) + '</b> <span class="q">' + rxP(p.peso) + '</span></td>' + p.regras.map(r => '<td class="c pl-ck">' + ic(r) + '</td>').join('') +
        '<td class="r"><span class="rd-pill ' + RV_RES[p.resultado] + '">' + p.resultado + '</span></td></tr><tr class="rv-d" id="rvD' + i + '" style="display:none;"><td colspan="' + (p.regras.length + 2) + '">' + p.regras.map(r => '<div class="pl-ck">' + ic(r) + '<span><b>' + r.n + '. ' + esc(r.nome) + ':</b> ' + esc(r.texto) + '</span></div>').join('') +
        '<a class="fd-glink" href="/pesquisa#ob-' + encodeURIComponent(p.ticker) + '">Abrir a ficha</a></td></tr>').join('') + '</tbody></table></div>' +
      '<div class="cx-leg" style="margin-top:8px;"><span>✓ ok</span><span>! atenção</span><span>✕ aplica-se</span><span>? decide tu</span><span>· toca numa linha para ver o porquê</span></div>';
  el.innerHTML = '<div class="card cx-sec">' + cab + corpo + '</div>';
}
function rvAbrir(i) { const d = document.getElementById('rvD' + i); if (d) d.style.display = d.style.display === 'none' ? '' : 'none'; }

// ── Fecho mensal (Carteira) ──
let fcMeses = null, fcMes = null;
const FC_M = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const fcNome = m => FC_M[Number(m.slice(5, 7)) - 1] + ' ' + m.slice(0, 4);
function fcRender() {
  const el = document.getElementById('fcSec');
  if (!el) return;
  if (!fcMeses) { fetch('/api/investimentos/fechos').then(r => r.ok ? r.json() : {meses: []}).then(d => { fcMeses = d.meses || []; if (fcMeses.length) { fcMes = fcMeses[0].mes; fcRender(); } }).catch(() => {}); return; }
  el.innerHTML = '<div class="card cx-sec"><div class="cx-head"><div class="card-title">Fecho do mês</div><select id="fcSel" aria-label="Mês" onchange="fcMes=this.value;fcRender()" class="fc-sel">' +
    fcMeses.map(m => '<option value="' + m.mes + '"' + (m.mes === fcMes ? ' selected' : '') + '>' + fcNome(m.mes) + '</option>').join('') + '</select></div><div id="fcCorpo" class="q">A fechar ' + fcNome(fcMes) + '…</div></div>';
  fetch('/api/investimentos/fecho?mes=' + fcMes).then(r => r.json()).then(F => {
    if (F.erro) throw new Error(F.erro);
    const C = F.carteira, T = F.contribuicoes.total, P = F.contribuicoes.posicoes, A = F.aportes, X = F.teses;
    const pc = v => v == null ? '—' : (v > 0 ? '+' : '') + Number(v).toLocaleString('pt-PT', {minimumFractionDigits: 1, maximumFractionDigits: 1}) + '%';
    const mx = Math.max(1, ...P.map(p => Math.abs(p.contribuicao)));
    const dif = C.r != null && C.msci_world != null ? C.r - C.msci_world : null;
    document.getElementById('fcCorpo').outerHTML = '<div><div class="cx-grid3">' +
      '<div class="disc-b"><div class="cx-lbl">Carteira no mês</div><div class="v ' + (C.r >= 0 ? 'cx-pos' : 'cx-neg') + '">' + pc(C.r) + '</div><div class="cx-sub">' + (T.contribuicao >= 0 ? '+' : '−') + rxE(Math.abs(T.contribuicao)) + ' · MSCI World ' + pc(C.msci_world) + ' · S&amp;P 500 ' + pc(C.sp500) + (dif != null ? ' · ' + (dif >= 0 ? 'acima' : 'abaixo') + ' do MSCI ' + Math.abs(dif).toLocaleString('pt-PT', {maximumFractionDigits: 1}) + ' pp' : '') + '</div></div>' +
      '<div class="disc-b"><div class="cx-lbl">Aportes</div><div class="v ' + (A.cumpre === false ? 'cx-neg' : '') + '">' + rxE(A.depositado) + '</div><div class="cx-sub">' + (A.alvo != null ? 'plano: ' + rxE(A.alvo) + ' por mês · ' + (A.cumpre ? 'cumprido' : 'abaixo do plano') : '') + '</div></div>' +
      '<div class="disc-b"><div class="cx-lbl">Teses</div><div class="v">' + (X.decisoes.length + X.mudancas.length + X.resultados.length) + '</div><div class="cx-sub">' + X.decisoes.length + ' decisões registadas · ' + X.resultados.length + ' resultados · ' + X.mudancas.length + ' mudanças de preço ou qualidade</div></div></div>' +
      '<div class="pq-sub" style="margin-top:14px;">Contribuição de cada posição</div>' + P.map(p => '<div class="fc-l"><span><b>' + esc(p.ticker) + '</b> <span class="q">' + esc(p.nome) + '</span></span><span class="fc-b"><i class="' + (p.contribuicao >= 0 ? 'p' : 'n') + '" style="width:' + (Math.abs(p.contribuicao) / mx * 50).toFixed(1) + '%;"></i></span><span class="num ' + (p.contribuicao >= 0 ? 'cx-pos' : 'cx-neg') + '">' + (p.contribuicao >= 0 ? '+' : '−') + rxE(Math.abs(p.contribuicao)) + '</span><span class="num q">' + pc(p.r == null ? null : p.r * 100) + '</span></div>').join('') +
      (X.decisoes.length || X.resultados.length || X.mudancas.length ? '<div class="pq-sub" style="margin-top:14px;">O que mudou nas teses</div>' +
        X.decisoes.map(d => '<div class="an-row"><span>' + esc(d.ticker) + ' · ' + esc(d.tipo) + ' <span class="q">' + p2data(d.data) + ' · ' + esc(d.razao) + '</span></span><span class="q">' + esc(d.estado) + '</span></div>').join('') +
        X.resultados.map(r => '<div class="an-row"><span>' + esc(r.ticker) + ' divulgou resultados</span><span class="q">' + p2data(r.data) + '</span></div>').join('') +
        X.mudancas.map(m => '<div class="an-row"><span>' + esc(m.ticker) + '</span><span>' + esc(m.de || '—') + ' → <b>' + esc(m.para || '—') + '</b>' + (m.score_de !== m.score_para ? ' · qualidade ' + m.score_de + ' → ' + m.score_para : '') + '</span></div>').join('') : '') +
      '<div class="q" style="margin-top:8px;">Rentabilidade ponderada no tempo (a mesma da evolução); contribuição = valor no fim − valor no início − compras do mês. ' + (F.guardado ? 'Fecho guardado.' : 'Fecho calculado agora e guardado.') + '</div></div>';
  }).catch(e => { const c = document.getElementById('fcCorpo'); if (c) c.textContent = 'Não foi possível fechar o mês: ' + e.message; });
}

// ── Custodia por corretora (Raio-X) ──
let CU = null, cuEdita = null;
function cuCarregar() { return fetch('/api/investimentos/custodia').then(r => r.ok ? r.json() : null).then(d => { CU = d; cuRender(); }).catch(() => {}); }
function cuRender() {
  const el = document.getElementById('cuSec');
  if (!el) return;
  if (!CU) { el.innerHTML = ''; cuCarregar(); return; }
  const campo = (id, rot, v, tipo) => '<label class="cu-f"><span>' + rot + '</span><input id="cu_' + id + '" type="' + (tipo || 'text') + '" value="' + esc(v ?? '') + '"' + (tipo === 'number' ? ' step="0.01" inputmode="decimal"' : '') + '></label>';
  const form = c => '<div class="cu-form">' + campo('nome', 'Nome', c.nome) + campo('entidade', 'Entidade de custódia', c.entidade) + campo('pais', 'País / supervisor', c.pais) +
    '<label class="cu-f"><span>Titularidade</span><select id="cu_titularidade">' + ['', 'Em nome próprio', 'Beneficiário (conta omnibus)', 'Outra'].map(o => '<option' + (o === (c.titularidade || '') ? ' selected' : '') + '>' + o + '</option>').join('') + '</select></label>' +
    campo('protecao', 'Protecção ao investidor', c.protecao) + campo('fonte', 'Fonte', c.fonte) + campo('actualizado_em', 'Data', c.actualizado_em || new Date().toISOString().slice(0, 10), 'date') +
    (c.automatico ? '' : campo('montante_manual', 'Montante (€)', c.montante, 'number')) +
    '<div class="cu-acc"><button class="btn btn-primary btn-sm" onclick="cuGuardar(\'' + esc(c.id || '') + '\')">Guardar</button><button class="btn btn-secondary btn-sm" onclick="cuEdita=null;cuRender()">Cancelar</button>' +
    (c.id && !c.automatico ? '<button class="btn btn-ghost btn-sm" onclick="cuApagar(\'' + esc(c.id) + '\')">Apagar</button>' : '') + '</div></div>';
  const linhas = CU.corretoras.map(c => cuEdita === c.id ? form(c) : '<div class="cu-l"><div class="h"><b>' + esc(c.nome || c.id) + '</b><span class="num">' + rxE(c.montante) + ' · ' + rxP(c.peso * 100) + '</span>' +
    '<button class="fd-glink" onclick="cuEdita=\'' + esc(c.id) + '\';cuRender()">Editar</button></div>' +
    '<div class="fd-br"><i style="width:' + (c.peso * 100).toFixed(1) + '%;background:' + (c.peso > CU.limite ? 'var(--warning)' : 'var(--accent-secondary)') + ';"></i></div>' +
    '<div class="q">' + (c.entidade || c.protecao ? [c.entidade && 'custódia: ' + esc(c.entidade), c.pais && esc(c.pais), c.titularidade && esc(c.titularidade), c.protecao && 'protecção: ' + esc(c.protecao)].filter(Boolean).join(' · ') + (c.fonte ? ' · fonte: ' + esc(c.fonte) : '') + (c.actualizado_em ? ' · ' + p2data(c.actualizado_em) : '') : 'Por preencher: entidade de custódia, titularidade e protecção.') +
    (c.automatico ? ' · montante: carteira e liquidez da XTB, calculado' : '') + '</div></div>').join('');
  el.innerHTML = '<div class="card cx-sec"><div class="cx-head"><div class="card-title">Custódia por corretora</div><span>' + rxE(CU.total) + ' · preenches tu, com fonte e data</span></div>' +
    (CU.alerta ? '<div class="cx-alert gold" style="margin:0 0 10px;"><b>' + CU.alerta.map(esc).join(', ') + ' com mais de ' + rxP(CU.limite * 100) + ' do total.</b> Se a corretora falhar, o que protege os títulos é a segregação e o mecanismo de protecção do país; confirma-os e regista-os aqui.</div>' : '') +
    linhas + (cuEdita === '' ? form({}) : '<button class="btn btn-secondary btn-sm" style="margin-top:8px;" onclick="cuEdita=\'\';cuRender()">Acrescentar corretora</button>') +
    '<div class="q" style="margin-top:8px;">O limite de concentração está nos Pressupostos. Nada aqui é verificado automaticamente: confirma no site da corretora e do supervisor.</div></div>';
}
function cuGuardar(id) {
  const v = k => { const e = document.getElementById('cu_' + k); return e ? e.value.trim() : undefined; };
  const nome = v('nome'); if (!nome) return alert('Indica o nome');
  const slug = id || nome.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_');
  const b = {nome, entidade: v('entidade'), pais: v('pais'), titularidade: v('titularidade'), protecao: v('protecao'), fonte: v('fonte'), actualizado_em: v('actualizado_em'), montante_manual: v('montante_manual')};
  fetch('/api/investimentos/custodia/' + encodeURIComponent(slug), {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(b)})
    .then(r => r.json()).then(d => { if (d.erro) throw new Error(d.erro); cuEdita = null; CU = null; cuRender(); }).catch(e => alert('Não foi possível guardar: ' + e.message));
}
function cuApagar(id) {
  if (!confirm('Apagar ' + id + '?')) return;
  fetch('/api/investimentos/custodia/' + encodeURIComponent(id), {method: 'DELETE'}).then(() => { CU = null; cuRender(); });
}

// ── Como correram as compras (face ao mesmo dinheiro no SXR8) ──
let AV = null;
function avRender(id) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!AV) { el.innerHTML = ''; fetch('/api/investimentos/avaliacao-compras').then(r => r.ok ? r.json() : null).then(d => { if (d) { AV = d; avRender(id); } }).catch(() => {}); return; }
  const R = AV.resumo, pc = v => v == null ? '—' : (v > 0 ? '+' : '') + (v * 100).toLocaleString('pt-PT', {minimumFractionDigits: 1, maximumFractionDigits: 1}) + '%';
  const cel = x => x ? '<b class="' + (x.diferenca >= 0 ? 'cx-pos' : 'cx-neg') + '">' + pc(x.diferenca) + '</b>' : '<span class="q">—</span>';
  el.innerHTML = '<div class="card cx-sec"><div class="cx-head"><div class="card-title">Como correram as compras</div><span>cada compra face ao mesmo dinheiro no SXR8, nas mesmas datas, em EUR</span></div>' +
    '<div class="an-row"><span>Compras à frente do SXR8 hoje</span><b>' + R.a_frente + ' de ' + R.n + '</b></div>' +
    '<div class="an-row"><span>Diferença média ponderada pelo valor</span><b class="' + ((R.diferenca_ponderada || 0) >= 0 ? 'cx-pos' : 'cx-neg') + '">' + pc(R.diferenca_ponderada) + '</b></div>' +
    '<div class="cx-wrap" style="margin-top:8px;"><table class="cx-table" style="min-width:560px;"><thead><tr><th>Compra</th><th class="r">Valor</th><th class="r">Hoje</th><th class="r">vs SXR8 aos 6 meses</th><th class="r">aos 12 meses</th><th class="r">hoje</th></tr></thead><tbody>' +
    AV.compras.map(c => '<tr><td><b>' + esc(c.ticker) + '</b> <span class="q">' + p2data(c.data) + '</span>' + (c.razao ? '<div class="q">' + esc(c.razao) + '</div>' : '') + '</td><td class="r">' + rxE(c.valor_eur) + '</td><td class="r">' + (c.hoje ? pc(c.hoje.r) : '—') + '</td><td class="r">' + cel(c.seis_meses) + '</td><td class="r">' + cel(c.doze_meses) + '</td><td class="r">' + cel(c.hoje) + '</td></tr>').join('') +
    '</tbody></table></div><div class="q" style="margin-top:6px;">Compras do mesmo activo no mesmo mês contam como uma. A razão aparece quando a decisão foi escrita no diário. Mede o método, não a sorte de um mês: lê-se ao fim de 6 a 12 meses.</div></div>';
}
