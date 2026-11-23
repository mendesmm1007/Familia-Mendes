// Partilhado por Investimentos, Objectivo e Pesquisa: fichas de observacao, Radar de investidores,
// painel lateral, plano de investimento, realocacao e situacao/baldes do plano.
let radarDados = null, radarVista = 'empresas', radarFiltro = 'todas';
const RD_POSTURA = {
  reforcar: ['Reforçar', 'rd-pos'], nova: ['Nova', 'rd-pos'], manter: ['Manter', 'rd-neu'], cautela: ['Cautela', 'rd-avi'],
  reduzir: ['Reduziu', 'rd-avi'], vendida: ['Vendida', 'rd-neg'], estudo: ['Em estudo', 'rd-cin'],
};
const RD_TOM = {positivo: ['Menção +', 'rd-pos'], risco: ['Menção: risco', 'rd-neg'], neutro: ['Menção', 'rd-cin']};
const RD_SINAL = {
  divergencia: ['Divergência', 'var(--warning)'], saida_tens: ['Saída', 'var(--danger)'], zona_compra: ['Zona de compra', 'var(--success)'],
  reforco_tens: ['Reforço', 'var(--success)'], cara_tens: ['Cara', 'var(--warning)'], risco_tens: ['Risco', 'var(--danger)'],
  consenso_tens: ['Consenso', 'var(--accent)'], candidata: ['Candidata', 'var(--text-3)'],
};
const RD_POSTURA_TEMA = {
  alerta: 'Alerta', contradicao: 'Mercado contraditório', oportunidade: 'Oportunidade', ceptico_do_alarmismo: 'Céptico do alarmismo',
  ignorar_o_incontrolavel: 'Ignorar o incontrolável', caso_a_caso: 'Caso a caso', justifica_se: 'Investimento justifica-se', optimizar: 'Optimizar',
  comprar: 'Comprar', arrendar: 'Arrendar', priorizar: 'Prioridade', paciencia: 'Paciência',
};
const rdPc = v => v == null ? '' : v.toLocaleString('pt-PT', {minimumFractionDigits: 1, maximumFractionDigits: 2}) + '%';
const rdPreco = (v, m) => v == null ? '—' : v.toLocaleString('pt-PT', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + (m === 'EUR' ? ' €' : ' $');
const rdPer = p => p ? p.replace(/^(\d{4})-T(\d)$/, '$2.º trim. $1') : '';

function carregarRadar() {
  radarDados = {};
  fetch('/api/investimentos/radar').then(r => r.json()).then(d => { radarDados = d; renderRadar(); })
    .catch(e => { radarDados = null; errorState(document.getElementById('rdInvConteudo') ? 'rdInvConteudo' : 'rdConteudo', e, carregarRadar, 'Não foi possível carregar o radar'); });
}
function rdVista(v) { radarVista = v; renderRadar(); }
function rdFiltro(f) { radarFiltro = f; renderRadar(); }
function rdAbrir(t) {
  if (radarDados && radarDados.empresas) return rdPainel(t);
  fetch('/api/investimentos/radar').then(r => r.json()).then(d => { radarDados = d; rdPainel(t); }).catch(() => {});
}

// Tom de uma leitura (posicao, saida, estudo ou mencao): pos | neu | avi | neg | cin
function rdTom(a) {
  if (!a) return 'cin';
  if (a.tipo === 'mencao') return {positivo: 'pos', risco: 'neg'}[a.tom] || 'cin';
  if (a.tipo === 'saida') return 'neg';
  if (a.tipo === 'estudo') return 'cin';
  return {reforcar: 'pos', nova: 'pos', manter: 'neu', cautela: 'avi', reduzir: 'avi'}[a.postura] || 'neu';
}
function rdRotulo(a) {
  if (a.tipo === 'mencao') return (RD_TOM[a.tom] || RD_TOM.neutro)[0];
  return (RD_POSTURA[a.postura] || [a.postura])[0];
}
const rdIniciais = n => n.split(' ').filter(Boolean).map(p => p[0]).slice(0, 2).join('').toUpperCase();
const RD_SINAL_TOM = {divergencia: 'avi', saida_tens: 'neg', zona_compra: 'pos', reforco_tens: 'pos', cara_tens: 'avi', risco_tens: 'neg', consenso_tens: 'neu', candidata: 'cin'};

function rdVjInfo(e) {
  const o = e.observacao, c = e.cotacao;
  if (!o || !o.valor_justo || !c) return '';
  const ratio = c.preco / o.valor_justo, pos = Math.max(0, Math.min(100, (ratio - 0.6) / 0.9 * 100));
  const desc = (1 - ratio) * 100;
  const cor = desc >= 30 ? 'var(--success)' : desc >= 0 ? 'var(--warning)' : 'var(--danger)';
  return '<span class="rdc-vj" title="Valor justo da ficha JF: ' + rdPreco(o.valor_justo, e.moeda) + '"><span class="bar"><i style="left:calc(' + pos.toFixed(1) + '% - 1px);"></i></span>' +
    '<span>VJ ' + rdPreco(o.valor_justo, e.moeda) + ' · <b style="color:' + cor + ';">' + Math.abs(desc).toFixed(0) + '% ' + (desc >= 0 ? 'abaixo' : 'acima') + '</b></span></span>';
}

function rdCartao(e, d) {
  const c = e.cotacao, sinal = d.sinais.find(s => s.ticker === e.ticker);
  let h = '<div class="rdc" onclick="rdAbrir(\'' + esc(e.ticker) + '\')">' +
    '<div class="rdc-h"><div><div class="rdc-tk">' + esc(e.ticker) + '</div><div class="rdc-nm">' + esc(e.nome) + '</div></div>' +
    '<div class="rdc-px"><b>' + rdPreco(c ? c.preco : null, e.moeda) + '</b>' +
    (c ? '<span style="color:' + (c.variacao_dia_pct >= 0 ? 'var(--success)' : 'var(--danger)') + ';">' + (c.variacao_dia_pct >= 0 ? '+' : '') + rdPc(c.variacao_dia_pct) + '</span>' : '') + '</div></div>';
  if (sinal) h += '<div class="rdc-sig ' + (RD_SINAL_TOM[sinal.tipo] || 'neu') + '"><i></i><span>' + esc(sinal.texto) + '</span></div>';
  const linhas = d.investidores.map(inv => {
    const a = e.por_investidor[inv.id] && e.por_investidor[inv.id].actual;
    if (!a) return '';
    const ultima = inv.cartas[inv.cartas.length - 1].periodo;
    return '<div class="rdc-inv"><span class="rdc-av ' + rdTom(a) + '">' + rdIniciais(inv.nome) + '</span>' +
      '<span><span class="n">' + esc(inv.nome.split(' ')[0]) + '</span> <span class="s">· ' + rdRotulo(a) + (a.periodo && a.periodo !== ultima ? ' (' + rdPer(a.periodo) + ')' : '') + '</span></span>' +
      '<span class="p">' + (a.tipo === 'posicao' && a.peso != null ? rdPc(a.peso) : '') + '</span></div>';
  }).join('');
  h += '<div class="rdc-invs">' + (linhas || '<span class="rdc-vazio">Nenhum investidor fala desta empresa.</span>') + '</div>';
  const vj = rdVjInfo(e);
  if (vj || e.tu) h += '<div class="rdc-f">' + (vj || '<span></span>') + (e.tu ? '<span class="rdc-tens">Tens ' + rdPc(e.tu.peso) + '</span>' : '') + '</div>';
  return h + '</div>';
}

function rdEmpresas(d) {
  const passa = e => {
    const acts = Object.values(e.por_investidor).map(v => v.actual).filter(Boolean);
    if (radarFiltro === 'tenho') return !!e.tu;
    if (radarFiltro === 'reforcar') return acts.some(a => a.postura === 'reforcar' || a.postura === 'nova');
    if (radarFiltro === 'alerta') return acts.some(a => rdTom(a) === 'neg' || rdTom(a) === 'avi' || a.valor_intrinseco === 'acima');
    return true;
  };
  const prio = t => { const s = d.sinais.find(x => x.ticker === t); return s ? s.prioridade : 9; };
  const lista = d.empresas.filter(passa).sort((a, b) => prio(a.ticker) - prio(b.ticker) || b.detentores - a.detentores || a.ticker.localeCompare(b.ticker));
  const chips = [['todas', 'Todas'], ['tenho', 'As que tenho'], ['reforcar', 'A reforçar'], ['alerta', 'Com alertas']];
  let h = '<div class="rd-chips">' + chips.map(c => '<button class="rd-chip' + (radarFiltro === c[0] ? ' on' : '') + '" onclick="rdFiltro(\'' + c[0] + '\')">' + c[1] + '</button>').join('') + '</div>';
  h += lista.length ? '<div class="rdc-grid">' + lista.map(e => rdCartao(e, d)).join('') + '</div>'
    : '<div class="card" style="padding:18px 20px;color:var(--text-4);font-size:12.5px;">Nenhuma empresa neste filtro.</div>';
  h += '<div class="rdc-leg"><span><i style="background:var(--success);"></i>Reforça ou nova</span><span><i style="background:var(--accent-ink);"></i>Mantém</span>' +
    '<span><i style="background:var(--warning);"></i>Cautela ou reduziu</span><span><i style="background:var(--danger);"></i>Vendeu ou alerta</span><span><i style="background:var(--text-4);"></i>Estudo ou menção</span></div>';
  return h;
}

function rdPainel(t) {
  const d = radarDados, e = d.empresas.find(x => x.ticker === t);
  if (!e) return;
  const c = e.cotacao, sinais = d.sinais.filter(s => s.ticker === t);
  let h = '<div class="rdd-h"><div><div class="rdc-tk" style="font-size:22px;">' + esc(e.ticker) + '</div><div class="rdc-nm" style="font-size:12.5px;">' + esc(e.nome) + (e.sector ? ' · ' + esc(e.sector) : '') + '</div></div>' +
    '<button class="rdd-x" onclick="rdFechar()" aria-label="Fechar">×</button></div><div class="rdd-b">';
  h += '<div class="rdd-kv"><div><div class="l">Cotação</div><div class="v">' + rdPreco(c ? c.preco : null, e.moeda) + '</div></div>' +
    '<div><div class="l">Valor justo JF</div><div class="v">' + (e.observacao && e.observacao.valor_justo ? rdPreco(e.observacao.valor_justo, e.moeda) : '—') + '</div></div>' +
    '<div><div class="l">Tu (XTB)</div><div class="v" style="color:' + (e.tu ? 'var(--accent-secondary)' : 'var(--text-4)') + ';">' + (e.tu ? rdPc(e.tu.peso) : 'Não tens') + '</div></div></div>';
  if (sinais.length) h += '<div class="rdd-sec"><h4>Sinais</h4>' + sinais.map(s => '<div class="rdc-sig ' + (RD_SINAL_TOM[s.tipo] || 'neu') + '" style="margin-bottom:6px;"><i></i><span>' + esc(s.texto) + '</span></div>').join('') + '</div>';
  if (e.tu) h += '<div class="rdd-sec"><h4>A tua posição</h4><div class="rd-txt">' + fmtEurVal(e.tu.valor_eur) + ' · ' + rdPc(e.tu.peso) + ' da carteira · ' + (e.tu.lucro_pct >= 0 ? '+' : '') + rdPc(e.tu.lucro_pct) + ' desde a compra</div></div>';
  if (e.observacao) h += '<div class="rdd-sec"><h4>Ficha de observação</h4><div class="rd-txt">' + esc(e.observacao.veredicto) + '</div>' +
    '<div style="margin-top:6px;"><span style="color:var(--accent-ink);cursor:pointer;font-size:12.5px;font-weight:600;" onclick="rdFechar();irParaFichas(\'' + esc(e.ticker) + '\')">Abrir ficha completa</span></div></div>';
  h += plChecklist(e);
  const invs = d.investidores.filter(i => e.por_investidor[i.id]);
  h += '<div class="rdd-sec"><h4>O que dizem os investidores</h4>' + (invs.length ? invs.map(inv => {
    const v = e.por_investidor[inv.id];
    return '<div class="rdd-inv" style="margin-bottom:10px;"><div class="rdd-inv-h"><span class="rdc-av ' + rdTom(v.actual) + '">' + rdIniciais(inv.nome) + '</span>' + esc(inv.nome) + '</div>' +
      v.historico.slice().reverse().map(x => '<div class="rdd-ev"><div class="per">' + rdPer(x.periodo) + '<b class="rd-pill rd-' + {pos: 'pos', neu: 'neu', avi: 'avi', neg: 'neg', cin: 'cin'}[rdTom(x)] + '">' + rdRotulo(x) + '</b>' +
        (x.tipo === 'posicao' && x.peso != null ? '<b style="color:var(--text-2);font-variant-numeric:tabular-nums;">' + rdPc(x.peso) + '</b>' : '') + '</div><div>' + esc(x.nota || '') + '</div></div>').join('') + '</div>';
  }).join('') : '<div class="rdc-vazio">Nenhum investidor fala desta empresa.</div>') + '</div>';
  h += '</div>';
  const [painel, ov] = rdGarantirPainel();
  // fora de contentores com transform, senao o position:fixed fica preso a eles
  if (painel.parentElement !== document.body) { document.body.appendChild(ov); document.body.appendChild(painel); }
  painel.innerHTML = h;
  painel.classList.add('on');
  ov.classList.add('on');
}
function rdGarantirPainel() {
  let painel = document.getElementById('rdPainel'), ov = document.getElementById('rdOverlay');
  if (!painel) {
    ov = document.createElement('div'); ov.className = 'rdd-ov'; ov.id = 'rdOverlay'; ov.onclick = rdFechar;
    painel = document.createElement('aside'); painel.className = 'rdd'; painel.id = 'rdPainel'; painel.setAttribute('aria-label', 'Detalhe da empresa');
  }
  return [painel, ov];
}
// Fichas vivem na Pesquisa; noutras paginas o link leva para la.
function irParaFichas(t) {
  if (!document.getElementById('tabEmpresas')) { location.href = '/pesquisa' + (t ? '#ob-' + t : ''); return; }
  pesqTab('empresas');
  if (t) pqAbrir(t);
}
function rdFechar() {
  const p = document.getElementById('rdPainel'), o = document.getElementById('rdOverlay');
  if (p) p.classList.remove('on');
  if (o) o.classList.remove('on');
}
window.addEventListener('hashchange', () => { const h = location.hash.match(/^#ob-(.+)$/); if (h && document.getElementById('pqB')) pqAbrir(decodeURIComponent(h[1])); });
document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape') rdFechar();
  const q = document.getElementById('pqQ') || document.getElementById('fdQ');
  if (ev.key === '/' && q && q.offsetParent && !/INPUT|TEXTAREA|SELECT/.test(ev.target.tagName)) { ev.preventDefault(); q.focus(); }
});

let radarInv = null, radarTemaFiltro = 'todos';
const RD_TOM_TEMA = {alerta: 'neg', oportunidade: 'pos', justifica_se: 'pos', contradicao: 'avi', ceptico_do_alarmismo: 'neu', caso_a_caso: 'neu', optimizar: 'neu', ignorar_o_incontrolavel: 'cin', comprar: 'neu', arrendar: 'neu', priorizar: 'avi', paciencia: 'pos'};
const RD_COR = {pos: 'var(--success)', neu: 'var(--accent-ink)', avi: 'var(--warning)', neg: 'var(--danger)', cin: 'var(--text-4)'};

function rdInvestidores(d) {
  if (!radarInv || !d.investidores.find(i => i.id === radarInv)) radarInv = d.investidores[0] && d.investidores[0].id;
  let h = '<div class="rdi-sel">' + d.investidores.map(inv => {
    const u = inv.cartas[inv.cartas.length - 1];
    const n = (u.posicoes || []).length;
    return '<button class="rdi-op' + (inv.id === radarInv ? ' on' : '') + '" onclick="rdInv(\'' + inv.id + '\')"><span class="rdi-av">' + rdIniciais(inv.nome) + '</span>' +
      '<span><div class="n">' + esc(inv.nome) + '</div><div class="m">' + inv.cartas.length + (inv.cartas.length === 1 ? ' carta' : ' cartas') + ' · ' + (n ? n + ' posições' : 'carteira por categorias') + ' · ' + rdPer(u.periodo) + '</div></span></button>';
  }).join('') + '</div>';
  const inv = d.investidores.find(i => i.id === radarInv);
  return inv ? h + rdInvestidor(inv) : h;
}

function rdInvestidor(inv) {
  const sel = radarDados._carta && radarDados._carta[inv.id];
  const c = inv.cartas.find(x => x.periodo === sel) || inv.cartas[inv.cartas.length - 1];
  let h = '<div class="rdi"><div class="rdi-hd"><div><div class="rdi-tt">' + esc(inv.nome) + '</div><div class="rdi-sub">' + esc(inv.fonte) + '</div></div>' +
    '<div class="rd-chips" style="margin:0;">' + inv.cartas.map(x => '<button class="rd-chip' + (x.periodo === c.periodo ? ' on' : '') + '" onclick="rdCarta(\'' + inv.id + '\',\'' + x.periodo + '\')">' + rdPer(x.periodo) + '</button>').join('') + '</div></div>' +
    '<div class="rdi-estilo">' + esc(inv.estilo) + '</div>' +
    '<div class="rdi-lead"><b>' + esc(c.titulo || rdPer(c.periodo)) + '</b><p>' + esc(c.resumo || '') + '</p></div>';

  const dp = c.desempenho;
  if (dp) {
    const k = (l, v, cor) => '<div><div class="l">' + l + '</div><div class="v"' + (cor ? ' style="color:' + cor + ';"' : '') + '>' + v + '</div></div>';
    const tiles = [
      dp.valor_usd != null && k('Carteira', rdPreco(dp.valor_usd, 'USD')),
      dp.ganho_pct != null && k('Ganho total', '+' + rdPc(dp.ganho_pct), 'var(--success)'),
      dp.tir_pct != null && k('TIR', rdPc(dp.tir_pct)),
      dp.anualizado_pct != null && k('Anualizado', rdPc(dp.anualizado_pct), 'var(--success)'),
      dp.sp500_anualizado_pct != null && k('S&P 500 anualizado', rdPc(dp.sp500_anualizado_pct)),
      dp.carteira_pct != null && k('Carteira no ano', rdPc(dp.carteira_pct), dp.carteira_pct >= 0 ? 'var(--success)' : 'var(--danger)'),
      dp.sp500_pct != null && k('S&P 500 no ano', rdPc(dp.sp500_pct)),
    ].filter(Boolean);
    if (tiles.length) h += '<div class="rdd-kv" style="margin-top:16px;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));">' + tiles.join('') + '</div>';
    if (dp.nota) h += '<div style="font-size:11px;color:var(--text-4);margin-top:6px;">' + esc(dp.nota) + '</div>';
  }

  let esq = '', dir = '';
  if (c.posicoes && c.posicoes.length) {
    const max = Math.max(...c.posicoes.map(p => Math.max(p.peso || 0, p.peso_anterior || 0)), 1);
    const temPeso = c.posicoes.some(p => p.peso != null);
    esq += '<div class="rdi-blk"><div class="rdi-h">Carteira' + (c.posicoes.some(p => p.peso_anterior != null) ? ' <span>· traço = carta anterior</span>' : '') + (temPeso ? '' : ' <span>· pesos não divulgados</span>') + '</div>' +
      c.posicoes.map(p => {
        const tom = rdTom({tipo: 'posicao', postura: p.postura});
        return '<div class="rdi-pos" title="' + esc(rdRotulo({tipo: 'posicao', postura: p.postura}) + ': ' + (p.nota || '')) + '" onclick="rdAbrir(\'' + esc(p.ticker) + '\')">' +
          '<span class="tk"><i style="background:' + RD_COR[tom] + ';"></i>' + esc(p.ticker) + '</span>' +
          '<span class="t">' + (p.peso != null ? '<i style="width:' + (p.peso / max * 100).toFixed(1) + '%;"></i>' : '') + (p.peso_anterior != null ? '<b style="left:' + (p.peso_anterior / max * 100).toFixed(1) + '%;"></b>' : '') + '</span>' +
          '<span class="v">' + (p.peso != null ? rdPc(p.peso) : rdRotulo({tipo: 'posicao', postura: p.postura})) + '</span></div>';
      }).join('') + (c.liquidez_pct ? '<div style="font-size:11px;color:var(--text-4);margin-top:4px;">Liquidez ' + rdPc(c.liquidez_pct) + '</div>' : '') + '</div>';
  }
  if (c.categorias) {
    const max = Math.max(...c.categorias.map(x => Math.max(x.peso, x.alocado_trimestre)), 1);
    esq += '<div class="rdi-blk"><div class="rdi-h">Carteira por categoria <span>· a carta não identifica as empresas</span></div>' +
      c.categorias.map(x => '<div class="rdi-pos" style="grid-template-columns:170px 1fr 54px;cursor:default;"><span style="font-weight:600;">' + esc(x.categoria) + '<div style="font-size:10.5px;font-weight:400;color:var(--text-4);">' + x.empresas + (x.empresas === 1 ? ' empresa' : ' empresas') + ' · ' + x.alocado_trimestre + '% do capital novo</div></span>' +
        '<span class="t"><i style="width:' + (x.peso / max * 100).toFixed(1) + '%;"></i></span><span class="v">' + x.peso + '%</span></div>').join('') + '</div>';
  }
  const evs = [];
  (c.operacoes || []).forEach(o => evs.push('<div class="rdi-ev"><span class="ic ' + (o.tipo === 'compra' ? 'c">+' : 'v">−') + '</span><span><b>' + esc(o.ticker) + '</b> · ' + (o.tipo === 'compra' ? 'compra' : 'venda') + (o.quantidade ? ' de ' + o.quantidade + ' a ' + rdPreco(o.preco, o.moeda) : '') +
    '<div class="q">' + esc(o.data.split('-').reverse().join('/')) + (o.nota ? ' · ' + esc(o.nota) : '') + '</div></span></div>'));
  (c.saidas || []).forEach(s => evs.push('<div class="rdi-ev"><span class="ic v">×</span><span><b>' + esc(s.ticker) + '</b> · saiu da carteira<div class="q">' + esc(s.nota) + '</div></span></div>'));
  if (evs.length) dir += '<div class="rdi-blk"><div class="rdi-h">O que mudou</div>' + evs.join('') + '</div>';
  if (c.estudo && c.estudo.length) dir += '<div class="rdi-blk"><div class="rdi-h">Em estudo</div>' + c.estudo.map(s => '<div class="rdi-ev"><span class="ic e">?</span><span><b>' + esc(s.ticker) + '</b><div class="q">' + esc(s.nota) + '</div></span></div>').join('') + '</div>';
  if (c.planos && c.planos.length) dir += '<div class="rdi-blk"><div class="rdi-h">Próximos passos</div>' + c.planos.map(p => '<div class="rdi-ev"><span class="ic p">→</span><span>' + esc(p) + '</span></div>').join('') + '</div>';
  if (c.carteira_descrita && c.carteira_descrita.length) dir += '<div class="rdi-blk"><div class="rdi-h">Restante carteira <span>· descrita sem nomes</span></div>' + c.carteira_descrita.map(x => '<div class="rdi-ev"><span class="ic e">·</span><span>' + esc(x) + '</span></div>').join('') + '</div>';
  if (esq || dir) h += '<div class="rdi-cols"><div>' + (esq || dir) + '</div><div>' + (esq ? dir : '') + '</div></div>';

  if (c.mencoes && c.mencoes.length) h += '<div class="rdi-blk"><div class="rdi-h">Empresas mencionadas</div><div class="rdi-men">' + c.mencoes.map(m => {
    const tom = rdTom({tipo: 'mencao', tom: m.tom});
    return '<div onclick="rdAbrir(\'' + esc(m.ticker) + '\')"><b><i style="background:' + RD_COR[tom] + ';"></i>' + esc(m.ticker) + ' <span style="font-weight:500;color:var(--text-4);font-size:11px;">' + (RD_TOM[m.tom] || RD_TOM.neutro)[0] + '</span></b>' + esc(m.nota) + '</div>';
  }).join('') + '</div></div>';
  if (c.seccoes && c.seccoes.length) h += rdSeccoes(c);
  if (c.citacoes && c.citacoes.length) h += '<div class="rdi-blk"><div class="rdi-h">Citações</div><div class="rdi-cit">' + c.citacoes.map(q => '<div>' + esc(q) + '</div>').join('') + '</div></div>';
  h += '<div class="rdi-ft">' + esc(c.documento || '') + (c.compilado_em ? ' · compilado em ' + esc(c.compilado_em) : '') + '<br>' + esc(c.aviso || '') + '</div></div>';
  return h;
}
// Carta completa, capitulo a capitulo (campo seccoes da ficha).
function rdSeccoes(c) {
  const n = c.seccoes.reduce((t, s) => t + s.pontos.length, 0);
  return '<div class="rdi-blk"><div class="rdi-h" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
    '<div>Carta completa <span>· ' + c.seccoes.length + ' capítulos · ' + n + ' pontos</span></div>' +
    '<button class="rd-chip" style="margin:0;" onclick="rdCaps(this)">Abrir todos</button></div>' +
    c.seccoes.map((s, i) => {
      const t = s.tabela;
      return '<details class="rdi-cap"><summary><span class="i">' + (i + 1) + '</span>' + esc(s.titulo) + '<span class="n">' + s.pontos.length + '</span></summary>' +
        '<ul>' + s.pontos.map(p => '<li>' + esc(p) + '</li>').join('') + '</ul>' +
        (t ? '<div class="rdi-tab">' + (t.titulo ? '<div class="tt">' + esc(t.titulo) + '</div>' : '') + '<table><thead><tr>' + t.colunas.map(x => '<th>' + esc(x) + '</th>').join('') + '</tr></thead><tbody>' +
          t.linhas.map(l => '<tr>' + l.map(x => '<td>' + esc(x) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>' : '') + '</details>';
    }).join('') + '</div>';
}
function rdCaps(b) {
  const caps = b.closest('.rdi-blk').querySelectorAll('details.rdi-cap'), abrir = [...caps].some(d => !d.open);
  caps.forEach(d => { d.open = abrir; });
  b.textContent = abrir ? 'Fechar todos' : 'Abrir todos';
}
function rdInv(id) { radarInv = id; renderRadar(); }
function rdCarta(inv, per) { radarDados._carta = Object.assign({}, radarDados._carta, {[inv]: per}); renderRadar(); }

function rdTemas(d) {
  const lab = {consenso: ['Consenso', 'pos'], divergencia: ['Divergência', 'avi'], uma_voz: ['Uma voz', 'cin']};
  const chips = [['todos', 'Todos'], ['divergencia', 'Divergência'], ['consenso', 'Consenso'], ['uma_voz', 'Uma voz']];
  const lista = d.temas.filter(t => radarTemaFiltro === 'todos' || t.leitura === radarTemaFiltro);
  let h = '<div class="rd-chips">' + chips.map(c => '<button class="rd-chip' + (radarTemaFiltro === c[0] ? ' on' : '') + '" onclick="rdTemaFiltro(\'' + c[0] + '\')">' + c[1] + ' <span style="opacity:.6;">' + (c[0] === 'todos' ? d.temas.length : d.temas.filter(t => t.leitura === c[0]).length) + '</span></button>').join('') + '</div>';
  h += '<div class="rdt-grid">' + lista.map(t => {
    const l = lab[t.leitura];
    return '<div class="rdt"><div class="rdt-h"><b>' + esc(t.titulo) + '</b><span class="rd-pill rd-' + l[1] + '">' + l[0] + '</span></div>' +
      t.vozes.map(v => {
        const tom = RD_TOM_TEMA[v.postura] || 'neu';
        return '<div class="rdt-voz"><span class="rdc-av ' + tom + '">' + rdIniciais(v.nome) + '</span><div><div class="q"><b>' + esc(v.nome.split(' ')[0]) + '</b> · <span style="color:' + RD_COR[tom] + ';font-weight:600;">' + esc(RD_POSTURA_TEMA[v.postura] || v.postura) + '</span> · ' + rdPer(v.periodo) + '</div>' + esc(v.resumo) + '</div></div>';
      }).join('') + '</div>';
  }).join('') + '</div>';
  return h;
}
function rdTemaFiltro(f) { radarTemaFiltro = f; renderRadar(); }

function renderRadar() {
  const d = radarDados;
  if (!d || !d.empresas) return;
  const vs = [['empresas', 'Empresas'], ['investidores', 'Investidores'], ['temas', 'Temas de mercado']];
  let h = '<div class="rdc-top"><div class="rd-seg">' + vs.map(v => '<button class="' + (radarVista === v[0] ? 'on' : '') + '" onclick="rdVista(\'' + v[0] + '\')">' + v[1] + '</button>').join('') + '</div>' +
    '<div class="rdc-resumo">' + d.investidores.length + ' investidores · ' + d.empresas.length + ' empresas · ' + d.sinais.length + ' sinais</div></div>';
  const aviso = '<div style="font-size:11px;color:var(--text-4);margin:16px 2px 8px;line-height:1.6;"><b>Resumos de cartas públicas de terceiros. Não constituem aconselhamento financeiro.</b></div>';
  // Pesquisa: investidores e temas sao sub-abas proprias.
  const inv = document.getElementById('rdInvConteudo'), tem = document.getElementById('rdTemConteudo');
  if (inv || tem) {
    if (inv) inv.innerHTML = rdInvestidores(d) + aviso;
    if (tem) tem.innerHTML = rdTemas(d) + aviso;
    return;
  }
  h += radarVista === 'empresas' ? rdEmpresas(d) : radarVista === 'investidores' ? rdInvestidores(d) : rdTemas(d);
  document.getElementById('rdConteudo').innerHTML = h + aviso;
}

// Pesquisa > Empresas: pesquisa e lista a esquerda, analise completa da empresa a direita (no telemovel, uma de cada vez).
const PQ_FAVOR = ['reforcar', 'nova'], PQ_CONTRA = ['cautela', 'reduzir', 'vendida'];
const PQ_LISTA = {quality_growth: 'Quality Growth', dividend_growth: 'Dividend Growth', garp: 'GARP', growth: 'Growth', value: 'Value'};
const PQ_COR = {jf: '#c9a84c', wk: '#3b82f6'};
const PQ_GRP = [['zona', 'Zona de compra'], ['abaixo', 'Abaixo do valor'], ['acima', 'Acima do valor'], ['sem', 'Sem valor intrínseco']];
const PQ_FILTROS = [['todas', 'Todas', () => true], ['nt', 'Fora da tecnologia', x => !x.tech], ['tens', 'As que tens', x => x.tens != null],
  ['ficha', 'Com análise', x => x.ficha], ['abaixo', 'Abaixo do valor', x => x.grp === 'zona' || x.grp === 'abaixo']];
let pqDados = null, pqFiltro = 'todas', pqQ = '', pqSel = null, pqDet = false, pqOrdem = [];
const pqPx = (v, m) => v == null ? '—' : v.toLocaleString('pt-PT', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + (m === 'EUR' ? ' €' : ' $');
const pqEur = v => Math.round(v).toLocaleString('pt-PT') + ' €';
const pqListas = v => v && v.listas ? v.listas.map(l => PQ_LISTA[l] || l).join(' · ') : '';
const pqNorm = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function pqLinhas(rd, an, obs) {
  const sat = {};
  ((an && an.realocacao && an.realocacao.satelite) || []).forEach(f => { sat[f.ticker] = f; });
  const transp = {};
  ((an && an.plano && an.plano.verificacoes) || []).filter(v => /^Empresa: /.test(v.regra)).forEach(v => { transp[v.regra.slice(9).toLowerCase()] = p2num(v.valor); });
  const fichas = {}; ((obs && obs.acoes) || []).forEach(a => { fichas[a.ticker] = a; });
  const limDiv = an && an.plano && an.plano.plano.valor_intrinseco ? an.plano.plano.valor_intrinseco.divergencia_prudente_pct : null;
  return rd.empresas.map(c => {
    const o = c.observacao, s = sat[c.ticker], f = fichas[c.ticker], preco = c.cotacao ? c.cotacao.preco : null;
    let fav = 0, con = 0, man = 0;
    Object.values(c.por_investidor || {}).forEach(x => {
      const a = x.actual || {};
      if (PQ_FAVOR.includes(a.postura) || (a.postura === 'mencao' && a.tom === 'positivo')) fav++;
      else if (PQ_CONTRA.includes(a.postura) || a.tom === 'risco') con++;
      else if (a.postura === 'manter') man++;
    });
    let est;
    if (o && o.valor_justo) {
      if (s && s.cumpre && !s.bloqueio) est = ['Elegível', 'rd-pos', 0, ''];
      else if (s && s.bloqueio) est = ['Bloqueada', 'rd-avi', 2, s.bloqueio];
      else est = ['À espera do preço', 'rd-neu', 1, s ? 'precisa de cair ' + p2pc(s.queda_pct) + (s.prudente ? ' (valor mais baixo das fontes)' : '') : ''];
    } else est = ['Sem análise', 'rd-cin', 3, 'sem análise não se compra'];
    const ck = (f && f.checklist) || [];
    return {t: c.ticker, nome: c.nome, sector: c.sector || '', moeda: c.moeda || 'USD', preco, dv: c.cotacao ? c.cotacao.variacao_dia_pct : null, tech: !!c.tech, tens: c.tu ? c.tu.peso : null,
      ficha: f && f.valor_justo ? f : null, data: o && o.compilado_em, est, s, fav, con, man, inv: c.por_investidor || {},
      jf: c.vi && c.vi.jf ? c.vi.jf.valor : (o && o.valor_justo) || null, wk: c.vi && c.vi.workolic ? c.vi.workolic.valor : null,
      jfl: pqListas(c.vi && c.vi.jf), wkl: pqListas(c.vi && c.vi.workolic), jfData: c.vi && c.vi.jf && c.vi.jf.data, wkData: c.vi && c.vi.workolic && c.vi.workolic.data,
      ckOk: ck.filter(x => x.estado === 'ok').length, ckN: ck.length, riscos: ((f && f.leitura_critica) || []).length,
      transp: transp[(c.nome || '').split(' ')[0].toLowerCase()] != null ? transp[(c.nome || '').split(' ')[0].toLowerCase()] : null};
  }).map(x => {
    const g = pqGap(x);
    x.prud = limDiv != null && g != null && g >= limDiv && x.wk < x.jf;
    x.vj = x.prud ? x.wk : (x.jf || x.wk);
    x.z = x.vj ? x.vj * 0.7 : null;
    x.desc = pqDesc(x.vj, x.preco);
    x.grp = x.desc == null ? 'sem' : x.preco <= x.z ? 'zona' : x.desc > 0 ? 'abaixo' : 'acima';
    x.busca = pqNorm(x.t + ' ' + x.nome + ' ' + x.sector + ' ' + (x.tech ? 'tecnologia' : ''));
    return x;
  });
}
const pqDesc = (v, p) => v && p ? (1 - p / v) * 100 : null;
const pqGap = x => x.jf && x.wk ? (Math.max(x.jf, x.wk) / Math.min(x.jf, x.wk) - 1) * 100 : null;
// Contexto: a API (gravado pela rotina semanal); sem ela (Flask local), os ficheiros de static/contexto.
function pqCarregarContexto() {
  const est = n => fetch('/static/contexto/' + n + '.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null);
  return fetch('/api/investimentos/contexto').then(r => r.ok ? r.json() : Promise.reject())
    .then(d => [d.empresas, d.gestores]).catch(() => Promise.all([est('empresas'), est('gestores')]));
}
function carregarEmpresas() {
  Promise.all([radarDados && radarDados.empresas ? Promise.resolve(radarDados) : fetch('/api/investimentos/radar').then(r => r.json()), obterAnalise(),
    fetch('/api/investimentos/observacao').then(r => r.json()).catch(() => ({acoes: []})),
    pqCarregarContexto()])
    .then(([rd, an, obs, [ctx, ges]]) => {
      radarDados = rd;
      pqDados = {an, linhas: pqLinhas(rd, an, obs), ctx: ctx || {empresas: {}, macro: []}, ges: ges || {gestores: []}};
      renderEmpresas(); renderRadar();
      const h = location.hash.match(/^#ob-(.+)$/);
      if (h) pqAbrir(decodeURIComponent(h[1]));
    })
    .catch(e => { pesqCarregado.empresas = false; errorState('pqConteudo', e, carregarEmpresas, 'Não foi possível carregar as empresas'); });
}
function pqContexto(an) {
  const R = an.realocacao || {}, pa = R.proximo_aporte, F = R.fases, A = an.plano && an.plano.aportes, si = an.situacao || {};
  const T = (an.carteira.posicoes || []).reduce((s, p) => s + p.valor, 0), livres = Math.max(0, 8 - (an.carteira.posicoes || []).filter(p => p.grupo === 'individual').length);
  const el = pqDados.linhas.filter(x => x.est[2] === 0).length, min = an.plano && an.plano.plano.aportes.anual_minimo;
  const k = (l, v, s, cor) => '<div class="card pq-k"><div class="cx-lbl">' + l + '</div><div class="v"' + (cor ? ' style="color:' + cor + ';"' : '') + '>' + v + '</div><div class="cx-sub">' + s + '</div></div>';
  return '<div class="pq-ctx">' +
    k('Disponível para investir', pqEur((pa ? pa.valor : 0) + (si.xtb_cash || 0)), (pa ? pqEur(pa.valor) + ' do aporte + ' : '') + pqEur(si.xtb_cash || 0) + ' parados na XTB') +
    k('Máximo numa empresa nova', '≈ ' + pqEur(T / 9), '10% da carteira de ' + pqEur(T) + (pa && pa.valor > T / 9 ? ': ' + pqEur(pa.valor) + ' numa só empresa passam o limite' : '')) +
    k('Elegíveis hoje', String(el), (F && F.fase === 1 ? 'fase 1 precisa de ' + pqEur(F.necessario_fase1) + (F.tech_acima ? ' fora da tecnologia' : '') + ' · ' : '') + livres + ' lugares livres', el ? 'var(--success)' : '') +
    k('Situação', pqEur(si.poupanca_mensal || 0) + '/mês', 'poupança média' + (A ? ' · aportes de ' + A.ano + ': ' + pqEur(A.depositado) + ' de ' + pqEur(min) : ''), (si.poupanca_mensal || 0) < 0 ? 'var(--danger)' : 'var(--success)') + '</div>';
}
// Encaixe no plano calculado com os dados de hoje (substitui o texto fixo das fichas).
function pqEncaixe(x) {
  const an = pqDados.an, T = (an.carteira.posicoes || []).reduce((s, p) => s + p.valor, 0), tech = an.carteira.tech_estimado_pct, F = an.realocacao && an.realocacao.fases;
  const livres = Math.max(0, 8 - (an.carteira.posicoes || []).filter(p => p.grupo === 'individual').length), pa = an.realocacao && an.realocacao.proximo_aporte;
  const it = [];
  if (x.tens != null) it.push(['manual', 'Tens ' + p2pc(x.tens) + ' em posição directa' + (x.transp != null ? ' e ' + p2pc(x.transp) + ' contando o que vem dentro dos ETF' : '') + ' (máx. 10% por empresa).']);
  else it.push(['ok', 'Não tens posição. O máximo para ficar nos 10% é cerca de ' + pqEur(T / 9) + (pa ? '; ' + pqEur(pa.valor) + ' davam ' + p2pc(pa.valor / (T + pa.valor) * 100) + ' da carteira' : '') + '.']);
  if (x.tech) it.push([tech > 50 ? 'viola' : 'ok', 'Conta como tecnologia, que está em ' + p2pc(tech) + ' (máx. 50%)' + (tech > 50 ? ': enquanto não descer, não recebe dinheiro.' : '.')]);
  else it.push(['ok', 'Fora da tecnologia' + (F && F.fase === 1 ? ': é o tipo de empresa de que a fase 1 precisa (faltam ' + pqEur(F.necessario_fase1) + ').' : '.')]);
  if (x.transp != null && x.transp >= 10) it.push(['viola', 'Acima do limite por empresa: não recebe, mas também não se apara enquanto a posição directa estiver abaixo de 12%.']);
  if (x.tens == null) it.push([livres > 0 ? 'ok' : 'viola', livres + ' lugares livres em 8 empresas.']);
  it.push(['manual', 'Antes da ordem: a razão numa frase no diário de decisões e 72 horas de espera.']);
  return it.map(([e, t]) => '<div class="pl-ck"><span class="ic ' + e + '">' + ({ok: '✓', viola: '✕', aviso: '!', manual: '○'}[e]) + '</span><span>' + t + '</span></div>').join('');
}
// Contexto semanal (docs/contexto/ROTINA.md): gestores mundiais, geopolitica e eventos. Leitura automatica, por rever.
const PQ_MOV = {reforcou: ['Reforçou', 'pos'], nova: ['Nova posição', 'pos'], manteve: ['Manteve', 'neu'], reduziu: ['Reduziu', 'avi'], saiu: ['Saiu', 'neg']};
const PQ_NIVEL = {alto: ['Alto', 'rd-neg'], medio: ['Médio', 'rd-avi'], baixo: ['Baixo', 'rd-pos']};
const PQ_VERD = {favoravel: ['✓', 'pos', 'Contexto favorável'], cautela: ['!', 'avi', 'Contexto pede cautela'], veta: ['✕', 'neg', 'Contexto veta a entrada']};
function pqGesDe(t) {
  const c = pqDados && pqDados.ctx.empresas && pqDados.ctx.empresas[t];
  if (c && c.gestores && c.gestores.length) return c.gestores;
  const out = [];
  ((pqDados && pqDados.ges.gestores) || []).forEach(g => {
    const p = (g.posicoes || []).find(x => x.ticker === t), m = (g.movimentos || []).find(x => x.ticker === t);
    if (p || m) out.push({gestor: g.id, peso_pct: p ? p.peso_pct : null, movimento: m ? m.movimento : (p ? 'manteve' : null), data: g.data_dados, fonte: g.fonte, url: g.url});
  });
  return out;
}
function pqGesMini(t) {
  const G = pqGesDe(t); if (!G.length) return '';
  const c = G.filter(g => g.movimento === 'reforcou' || g.movimento === 'nova').length, v = G.filter(g => g.movimento === 'reduziu' || g.movimento === 'saiu').length;
  return ' · ' + G.length + ' gestores' + (c ? ' <b style="color:var(--success);">↑' + c + '</b>' : '') + (v ? ' <b style="color:var(--danger);">↓' + v + '</b>' : '');
}
const pqUsd = v => v >= 1e9 ? (v / 1e9).toLocaleString('pt-PT', {maximumFractionDigits: 1}) + ' MM$' : v >= 1e6 ? (v / 1e6).toLocaleString('pt-PT', {maximumFractionDigits: 1}) + ' M$' : Math.round(v / 1e3).toLocaleString('pt-PT') + ' mil $';
const pqLink = (f, u) => f ? (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(f) + '</a>' : esc(f)) : '';
function pqInsRotina(I) {
  if (!I) return '';
  const op = (o, t) => o && o.n != null ? '<div class="an-row"><span>' + t + '</span><b>' + o.n + (o.n === 1 ? ' operação' : ' operações') + (o.valor_usd != null ? ' · ' + pqUsd(o.valor_usd) : '') + '</b></div>' : '';
  return '<div class="pq-sub" style="margin-top:12px;">Administradores · últimos ' + (I.periodo_dias || 90) + ' dias</div>' + op(I.compras, 'Compras') + op(I.vendas, 'Vendas' + (I.programadas ? ' (programadas)' : '')) +
    (I.leitura ? '<div class="rd-txt" style="margin-top:4px;">' + esc(I.leitura) + '</div>' : '') + '<div class="q">' + pqLink(I.fonte, I.url) + '</div>';
}
const PQ_INS = {};
function pqInsiders(t) {
  const desenhar = I => {
    const el = document.getElementById('pqIns');
    if (!el || el.dataset.t !== t || !I || I.sem_dados) return;
    const usd = v => v ? ' · ' + pqUsd(v) : '';
    const linha = o => '<div class="an-row"><span>' + esc(o.nome) + ' <span class="q">· ' + esc(o.cargo || '') + ' · ' + p2data(o.data) + '</span></span><b>' + usd(o.valor).slice(3) + (o.pct_posicao != null ? ' <span class="q">' + Math.round(o.pct_posicao * 100) + '% da posição</span>' : '') + '</b></div>';
    el.innerHTML = '<div class="pq-sub" style="margin-top:12px;">Administradores · últimos 12 meses</div>' +
      '<div class="an-row"><span>Compras em mercado</span><b class="' + (I.compras.n ? 'cx-pos' : '') + '">' + I.compras.n + (I.compras.n === 1 ? ' compra' : ' compras') + usd(I.compras.valor) + '</b></div>' +
      '<div class="an-row"><span>Vendas <span class="q">(sinal fraco)</span></span><b>' + I.vendas.n + (I.vendas.n === 1 ? ' venda' : ' vendas') + usd(I.vendas.valor) + '</b></div>' +
      (I.outras ? '<div class="q">' + I.outras + ' outras operações (prémios em acções, ofertas, exercício de opções) não contam.</div>' : '') +
      (I.compras_lista.length ? '<div class="q" style="margin-top:6px;">Quem comprou</div>' + I.compras_lista.map(linha).join('') : '') +
      (I.maiores_vendas.length ? '<details style="margin-top:6px;"><summary class="q" style="cursor:pointer;">Maiores vendas</summary>' + I.maiores_vendas.map(linha).join('') + '</details>' : '') +
      '<div class="rd-txt" style="margin-top:4px;">' + esc(I.leitura) + '</div><div class="q">' + esc(I.fonte) + '</div>';
  };
  if (PQ_INS[t]) return desenhar(PQ_INS[t]);
  fetch('/api/investimentos/insiders?ticker=' + encodeURIComponent(t)).then(r => r.ok ? r.json() : null).then(I => { PQ_INS[t] = I; desenhar(I); }).catch(() => {});
}
function pqContextoEmpresa(x) {
  const C = (pqDados.ctx.empresas || {})[x.t], G = pqGesDe(x.t), nomeG = id => { const g = (pqDados.ges.gestores || []).find(k => k.id === id); return g ? g.nome : id; };
  const hoje = new Date().toISOString().slice(0, 10);
  let h = '<div class="rdd-sec pq-ctxs"><h4>Contexto <span class="pq-auto">leitura automática · por rever' + (C && C.actualizado_em ? ' · ' + p2data(C.actualizado_em) : '') + '</span></h4>';
  if (!C && !G.length) { setTimeout(() => pqInsiders(x.t), 0); return h + '<div class="cx-alert dash">Ainda sem leitura para esta empresa. A rotina semanal lê 10 empresas por semana e os gestores todas as semanas.</div><div id="pqIns" data-t="' + esc(x.t) + '"></div></div>'; }
  if (C && C.veredicto && PQ_VERD[C.veredicto.nivel]) {
    const V = PQ_VERD[C.veredicto.nivel];
    h += '<div class="pq-verd"><span class="rdc-av ' + V[1] + '">' + V[0] + '</span><div><b>' + V[2] + '</b><div class="rd-txt">' + esc(C.veredicto.texto || '') + '</div><div class="q">É só contexto: não muda o valor intrínseco nem as regras do plano.</div></div></div>';
  }
  h += '<div class="pq-g2"><div>';
  if (G.length) {
    const n = k => G.filter(g => k.includes(g.movimento)).length, c = n(['reforcou', 'nova']), r = n(['reduziu']), s = n(['saiu']), m = G.length - c - r - s, w = v => (v / G.length * 100).toFixed(1) + '%';
    h += '<div class="pq-sub">Gestores mundiais · ' + G.length + ' de ' + (pqDados.ges.gestores || []).length + ' acompanhados</div>' +
      '<div class="pq-cons"><i style="width:' + w(c) + ';background:var(--success);"></i><i style="width:' + w(m) + ';background:var(--text-4);"></i><i style="width:' + w(r) + ';background:var(--warning);"></i><i style="width:' + w(s) + ';background:var(--danger);"></i></div>' +
      '<div class="cx-leg" style="margin-bottom:6px;"><span><b style="background:var(--success)"></b>' + c + ' compraram</span><span><b style="background:var(--text-4)"></b>' + m + ' mantiveram</span><span><b style="background:var(--warning)"></b>' + r + ' reduziram</span><span><b style="background:var(--danger)"></b>' + s + ' saíram</span></div>' +
      G.map(g => { const M = PQ_MOV[g.movimento] || ['Tem posição', 'neu']; return '<div class="an-row"><span>' + esc(nomeG(g.gestor)) + (g.peso_pct != null ? ' <span class="q">· ' + p2pc(g.peso_pct) + ' da carteira</span>' : '') + '<div class="q">' + pqLink(g.fonte, g.url) + (g.data ? ' · ' + p2data(g.data) : '') + '</div></span><b class="rd-pill rd-' + M[1] + '">' + M[0] + '</b></div>'; }).join('');
  } else h += '<div class="pq-sub">Gestores mundiais</div><div class="q">Nenhum dos gestores acompanhados publica posição nesta empresa.</div>';
  h += '</div><div>';
  const ev = [].concat((C && C.eventos) || [], (pqDados.ctx.macro || []).map(m => Object.assign({tipo: 'macro'}, m))).filter(e => e.data >= hoje).sort((a, b) => a.data < b.data ? -1 : 1).slice(0, 5);
  h += '<div class="pq-sub">Próximos eventos</div>' + (ev.length ? ev.map(e => '<div class="pq-ev"><span class="dt">' + p2data(e.data).slice(0, 5) + '</span><span>' + esc(e.titulo) + (e.estimada ? ' <span class="q">(data estimada)</span>' : '') + '</span><span class="rd-pill ' + (e.tipo === 'resultados' ? 'rd-avi' : e.tipo === 'regulacao' ? 'rd-neg' : 'rd-cin') + '">' + ({resultados: 'resultados', regulacao: 'regulação', macro: 'macro'}[e.tipo] || esc(e.tipo || '')) + '</span></div>').join('') : '<div class="q">Sem eventos com data.</div>');
  // Administradores a 12 meses pelo Yahoo; sem dados (ex.: europeias), fica a leitura da rotina (90 dias).
  h += '<div id="pqIns" data-t="' + esc(x.t) + '">' + pqInsRotina(C && C.insiders) + '</div>';
  setTimeout(() => pqInsiders(x.t), 0);
  if (C && C.noticias && C.noticias.length) h += '<div class="pq-sub" style="margin-top:12px;">Últimos 30 dias</div>' + C.noticias.map(n => '<div class="pq-nt"><span class="q">' + p2data(n.data) + ' · ' + pqLink(n.fonte, n.url) + '</span>' + esc(n.titulo) + '</div>').join('');
  h += '</div></div>';
  if (C && (C.regioes || (C.riscos && C.riscos.length))) {
    h += '<div class="pq-g2"><div>';
    if (C.regioes && C.regioes.itens) h += '<div class="pq-sub">Receita por região</div>' + C.regioes.itens.map(r => '<div class="pq-reg"><span>' + esc(r.regiao) + '</span><span class="br"><i style="width:' + Math.min(100, r.pct || 0) + '%;"></i></span><span class="num">' + (r.pct != null ? p2pc(r.pct) : '—') + '</span></div>').join('') + '<div class="q">' + pqLink(C.regioes.fonte, C.regioes.url) + (C.regioes.data ? ' · ' + p2data(C.regioes.data) : '') + '</div>';
    h += '</div><div>';
    if (C.riscos && C.riscos.length) h += '<div class="pq-sub">Riscos geopolíticos e macro</div>' + C.riscos.map(r => { const N = PQ_NIVEL[r.nivel] || ['—', 'rd-cin']; return '<div class="pq-risk"><div><b>' + esc(r.titulo) + '</b> <span class="rd-pill ' + N[1] + '">' + N[0] + '</span></div><div class="rd-txt">' + esc(r.texto || '') + '</div><div class="q">' + pqLink(r.fonte, r.url) + '</div></div>'; }).join('');
    h += '</div></div>';
  }
  return h + '</div>';
}
function pqDescTxt(x) { return x.desc == null ? 'sem valor' : (x.desc >= 0 ? '−' : '+') + Math.round(Math.abs(x.desc)) + '%'; }
function pqBusca() {
  const n = pqNorm(pqQ).trim(), L = pqDados.linhas;
  if (!n) return L.slice();
  const ini = x => pqNorm(x.t).startsWith(n) || pqNorm(x.nome).startsWith(n) ? 0 : 1;
  return L.filter(x => x.busca.includes(n)).sort((a, b) => ini(a) - ini(b));
}
function renderEmpresas() {
  const svg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
  const vistas = typeof fdVistas === 'function' ? fdVistas() : '';
  const cal = (typeof smRender === 'function' ? '<div id="smSem"></div>' : '') + (typeof rsRenderCal === 'function' ? '<div id="rsCal"></div>' : '') + (typeof aaRender === 'function' ? '<div id="aaSec"></div>' : '');
  if (vistas && pqVista !== 'lista') {
    document.getElementById('pqConteudo').innerHTML = pqContexto(pqDados.an) + cal + vistas + '<div id="fdConteudo"></div>';
    if (cal) pqTopo();
    fdRender();
    return;
  }
  document.getElementById('pqConteudo').innerHTML = pqContexto(pqDados.an) + cal + vistas +
    '<div class="pq-b' + (pqDet ? ' det' : '') + '" id="pqB"><div class="card pq-lst"><div class="pq-cab"><label class="pq-srch">' + svg +
    '<input id="pqQ" type="search" placeholder="Pesquisar empresa, ticker ou sector" autocomplete="off" aria-label="Pesquisar empresa" oninput="pqQ=this.value;pqLista()" onkeydown="pqTecla(event)"><kbd>/</kbd></label>' +
    '<div class="pq-chips" id="pqChips"></div></div><div class="pq-rows" id="pqRows" role="listbox" aria-label="Empresas"></div></div>' +
    '<article class="card pq-fic" id="pqFic" aria-live="polite"></article></div>';
  document.getElementById('pqQ').value = pqQ;
  if (cal) pqTopo();
  pqLista();
}
function pqTopo() {
  if (typeof smRender === 'function') smRender();
  if (typeof rsRenderCal === 'function') rsRenderCal();
  if (typeof aaRender === 'function') aaRender();
}
function pqLinha(x) {
  return '<div class="pq-row' + (x.t === pqSel ? ' sel' : '') + '" role="option" tabindex="0" data-t="' + esc(x.t) + '" aria-selected="' + (x.t === pqSel) + '" onclick="pqAbrir(\'' + esc(x.t) + '\')" onkeydown="if(event.key===\'Enter\')pqAbrir(\'' + esc(x.t) + '\')">' +
    '<span class="tk">' + esc(x.t) + '</span><span class="nm">' + esc(x.nome) + (x.tens != null ? ' <span class="cx-chip">tens ' + p2pc(x.tens) + '</span>' : '') +
    '<small>' + esc(x.sector) + (x.ficha ? ' · com análise' : '') + pqGesMini(x.t) + '</small></span><span class="pq-d ' + x.grp + '">' + pqDescTxt(x) + '</span></div>';
}
function pqLista() {
  const base = pqBusca(), f = PQ_FILTROS.find(k => k[0] === pqFiltro)[2], l = base.filter(f);
  document.getElementById('pqChips').innerHTML = PQ_FILTROS.map(([k, n, fn]) => '<button class="' + (pqFiltro === k ? 'on' : '') + '" onclick="pqFiltro=\'' + k + '\';pqLista()">' + n + ' · ' + base.filter(fn).length + '</button>').join('');
  let h = '';
  if (!l.length) {
    h = '<div class="pq-vazio">' + (pqQ.trim() ? '<b>"' + esc(pqQ.trim()) + '" não está no universo de pesquisa.</b> Envia a análise (PDF, texto ou vídeo) e a ficha é montada a partir dela' + (typeof aaPedirDaPesquisa === 'function' ? ', ou <button class="fd-glink" onclick="aaPedirDaPesquisa(\'' + esc(pqQ.trim().toUpperCase()) + '\')">pede o estudo</button> para uma primeira leitura.' : '.') : 'Nenhuma empresa neste filtro.') + '</div>';
    pqOrdem = [];
  } else if (pqQ.trim()) { pqOrdem = l; h = l.map(pqLinha).join(''); }
  else {
    pqOrdem = [];
    PQ_GRP.forEach(([g, n]) => {
      const G = l.filter(x => x.grp === g).sort((a, b) => (b.desc == null ? -999 : b.desc) - (a.desc == null ? -999 : a.desc));
      if (G.length) { pqOrdem.push(...G); h += '<div class="pq-grp">' + n + ' · ' + G.length + '</div>' + G.map(pqLinha).join(''); }
    });
  }
  document.getElementById('pqRows').innerHTML = h;
  if (!pqSel || !pqDados.linhas.find(x => x.t === pqSel)) pqSel = pqOrdem.length ? pqOrdem[0].t : null;
  if (document.getElementById('pqFic').dataset.t !== pqSel) pqFicha();
}
function pqTecla(ev) {
  const i = pqOrdem.findIndex(x => x.t === pqSel);
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    const n = pqOrdem[Math.max(0, Math.min(pqOrdem.length - 1, i + (ev.key === 'ArrowDown' ? 1 : -1)))];
    if (n) { pqSel = n.t; pqMarcar(); pqFicha(); }
  } else if (ev.key === 'Enter' && pqOrdem.length) { ev.preventDefault(); pqAbrir(i >= 0 ? pqSel : pqOrdem[0].t); }
  else if (ev.key === 'Escape' && pqQ) { pqQ = ''; ev.target.value = ''; pqLista(); }
}
function pqMarcar() {
  document.querySelectorAll('#pqRows .pq-row').forEach(r => { const on = r.dataset.t === pqSel; r.classList.toggle('sel', on); r.setAttribute('aria-selected', on); if (on) r.scrollIntoView({block: 'nearest'}); });
}
function pqAbrir(t) {
  pqSel = t; pqDet = true;
  if (!pqDados || !document.getElementById('pqB')) return;
  pqMarcar(); pqFicha();
  document.getElementById('pqB').classList.add('det');
  history.replaceState(null, '', location.pathname + location.search + '#ob-' + encodeURIComponent(t));
  if (window.matchMedia('(max-width: 860px)').matches) document.getElementById('pqB').scrollIntoView({block: 'start'});
}
function pqVoltar() {
  pqDet = false;
  document.getElementById('pqB').classList.remove('det');
  history.replaceState(null, '', location.pathname + location.search);
  const r = document.querySelector('#pqRows .pq-row.sel'); if (r) r.scrollIntoView({block: 'center'});
}
function pqRegua(x) {
  if (!x.vj || !x.preco) return '';
  const vs = [x.preco, x.z, x.jf, x.wk].filter(v => v), lo = Math.min(...vs) * 0.85, hi = Math.max(...vs) * 1.08, p = v => ((v - lo) / (hi - lo) * 100).toFixed(1) + '%';
  return '<div class="pq-rg" role="img" aria-label="Preço ' + pqPx(x.preco, x.moeda) + ', zona de compra até ' + pqPx(x.z, x.moeda) + '"><div class="tr"></div><div class="zn" style="width:' + p(x.z) + ';"></div>' +
    (x.jf ? '<div class="vk" style="left:' + p(x.jf) + ';background:' + PQ_COR.jf + ';"></div><div class="lb" style="left:' + p(x.jf) + ';">JF ' + pqPx(x.jf, x.moeda) + '</div>' : '') +
    (x.wk ? '<div class="vk" style="left:' + p(x.wk) + ';background:' + PQ_COR.wk + ';"></div><div class="lb wk" style="left:' + p(x.wk) + ';">Workolic ' + pqPx(x.wk, x.moeda) + '</div>' : '') +
    '<div class="pr" style="left:' + p(x.preco) + ';"></div></div>' +
    '<div class="cx-leg"><span><b style="background:var(--success-dim);width:12px;"></b>Zona de compra (30% abaixo do valor)</span><span><b style="background:' + PQ_COR.jf + ';width:2px;height:11px;"></b>Jornada Financeira</span><span><b style="background:' + PQ_COR.wk + ';width:2px;height:11px;"></b>Workolic</span><span><b style="background:var(--text-1);border-radius:50%;"></b>Preço hoje</span></div>';
}
function pqFicha() {
  const el = document.getElementById('pqFic'), x = pqDados.linhas.find(r => r.t === pqSel);
  el.dataset.t = pqSel || '';
  if (!x) { el.innerHTML = '<div class="pq-vazio">Escolhe uma empresa na lista.</div>'; return; }
  const f = x.ficha, s = x.s, g = pqGap(x), GN = Object.fromEntries(PQ_GRP);
  const kv = (l, v, sub) => '<div><span class="q">' + l + '</span><b>' + v + '</b><span class="q">' + sub + '</span></div>';
  let h = '<button class="btn btn-secondary btn-sm pq-voltar" onclick="pqVoltar()">← Voltar à lista</button>' +
    '<div class="pq-fh"><div><div class="tk">' + esc(x.t) + '</div><h2>' + esc(x.nome) + '</h2><div class="q">' + esc(x.sector) + ' · ' + (x.tech ? 'tecnologia' : 'fora da tecnologia') + (x.data ? ' · análise de ' + p2data(x.data) : '') + '</div></div>' +
    '<div class="pq-fe"><span class="pq-d ' + x.grp + '">' + GN[x.grp] + (x.desc != null ? ' · ' + pqDescTxt(x) : '') + '</span>' + (x.tens != null ? '<span class="cx-chip">tens ' + p2pc(x.tens) + '</span>' : '') + '</div></div>' +
    '<div class="pq-kv">' + kv('Preço hoje', pqPx(x.preco, x.moeda), x.dv != null ? (x.dv > 0 ? '+' : '') + p2pc(x.dv) + ' no dia' : '') +
    kv('<span class="pq-dot" style="background:' + PQ_COR.jf + ';"></span>Jornada Financeira', pqPx(x.jf, x.moeda), x.jf ? (x.jfl || 'Valores Intrínsecos') + (x.jfData ? ' · ' + p2data(x.jfData) : '') : 'sem valor nesta fonte') +
    kv('<span class="pq-dot" style="background:' + PQ_COR.wk + ';"></span>Workolic', pqPx(x.wk, x.moeda), x.wk ? (x.prud ? 'conta este valor (mais baixo)' : (x.wkl || 'Holygrail AI')) + (x.wkData ? ' · ' + p2data(x.wkData) : '') : 'sem valor nesta fonte') +
    kv('Zona de compra', pqPx(x.z, x.moeda), x.vj ? '30% abaixo de ' + pqPx(x.vj, x.moeda) : 'precisa de valor intrínseco') + '</div>';
  h += '<div class="rdd-sec"><h4>Preço face ao valor</h4>' + (pqRegua(x) || '<div class="q">Sem valor intrínseco em nenhuma das fontes.</div>') +
    (g != null && g >= 25 ? '<div class="cx-alert gold"><b>As fontes divergem ' + Math.round(g) + '%.</b> ' + (x.prud ? 'Pela regra prudente conta o valor mais baixo (' + pqPx(Math.min(x.jf, x.wk), x.moeda) + ').' : 'O valor mais baixo é o da Jornada Financeira, que o plano já usa.') + ' Antes de decidir, a análise tem de explicar a diferença.</div>' : '') + '</div>';
  if (typeof fdSeccaoFicha === 'function') h += fdSeccaoFicha(x);
  if (typeof rsSeccaoFicha === 'function') h += rsSeccaoFicha(x);
  h += pqContextoEmpresa(x);
  h += '<div class="rdd-sec"><h4>O que o plano diz</h4><div class="an-row"><span>Estado</span><span class="rd-pill ' + x.est[1] + '">' + x.est[0] + '</span></div>' +
    (x.est[3] ? '<div class="an-row"><span>Porquê</span><b style="color:var(--warning);text-align:right;">' + esc(x.est[3]) + '</b></div>' : '') +
    (s ? '<div class="an-row"><span>Entra a</span><b>' + pqPx(s.preco_entrada, x.moeda) + '</b></div>' : '') + '<div style="margin-top:8px;">' + pqEncaixe(x) + '</div>' +
    (x.est[2] === 0 ? '<a class="btn btn-primary btn-sm" style="margin-top:10px;" href="/investimentos?tab=plano&decidir=' + encodeURIComponent(x.t) + '#p2Diario">Registar decisão</a>' : '') + '</div>';
  if (f) {
    h += '<div class="rdd-sec"><h4>Análise fundamental · ' + esc(f.fonte || '') + '</h4><div class="q" style="margin-bottom:6px;">' + esc(f.documento || '') + (f.compilado_em ? ' · ficha de ' + p2data(f.compilado_em) : '') + '</div>' +
      '<div class="rd-txt"><b>' + esc(f.veredicto || '') + '</b></div>' + (f.resumo ? '<div class="rd-txt" style="margin-top:6px;">' + esc(f.resumo) + '</div>' : '') + '</div>';
    if (f.metricas) h += '<div class="rdd-sec"><h4>Números</h4>' + f.metricas.map(m => '<div class="an-row" style="align-items:flex-start;"><span>' + esc(m.nome) + (m.nota ? '<div class="q">' + esc(m.nota) + '</div>' : '') + '</span><b style="text-align:right;">' + esc(m.valor) + '</b></div>').join('') + '</div>';
    if (f.checklist) h += '<div class="rdd-sec"><h4>Checklist · ' + x.ckOk + '/' + x.ckN + '</h4>' + f.checklist.map(c => '<div class="pl-ck"><span class="ic ' + (c.estado === 'ok' ? 'ok' : c.estado === 'falha' ? 'viola' : 'aviso') + '">' + (c.estado === 'ok' ? '✓' : c.estado === 'falha' ? '✕' : '!') + '</span><span>' + esc(c.criterio) + ' · <b>' + esc(c.resultado) + '</b></span></div>').join('') + '</div>';
    if (f.pilares) h += '<div class="rdd-sec"><h4>Pilares de qualidade</h4>' + f.pilares.map(p => '<div class="an-row"><span>' + esc(p.nome) + '</span><b style="color:var(--gold, #fbbf24);">' + '★'.repeat(p.nota) + '<span style="color:var(--border);">' + '★'.repeat(5 - p.nota) + '</span></b></div>').join('') + '</div>';
    if (f.tese_fonte) h += '<div class="rdd-sec"><h4>Tese da fonte</h4><div class="rd-txt">' + esc(f.tese_fonte) + '</div></div>';
    if (f.leitura_critica) h += '<div class="rdd-sec"><h4>Leitura crítica · ' + f.leitura_critica.length + ' riscos</h4>' + f.leitura_critica.map(c => '<div class="ob-crit"><b>' + esc(c.titulo) + '.</b> ' + esc(c.texto) + '</div>').join('') + '</div>';
    if (f.gatilhos) h += '<div class="rdd-sec"><h4>Gatilhos</h4>' + f.gatilhos.map(gt => '<div class="an-row" style="align-items:flex-start;"><span>' + (gt.tipo === 'preco_max' ? 'Preço ≤ ' + pqPx(gt.valor, x.moeda) : esc(gt.condicao || '')) + '<div class="q">' + esc(gt.accao) + '</div></span><b style="color:' + (gt.tipo === 'preco_max' && x.preco <= gt.valor ? 'var(--success)' : 'var(--text-4)') + ';">' + (gt.tipo === 'preco_max' ? (x.preco <= gt.valor ? 'Activo' : 'Inactivo') : 'Vigiar') + '</b></div>').join('') + '</div>';
  } else h += '<div class="rdd-sec"><h4>Análise fundamental</h4><div class="cx-alert dash">Ainda não há análise. Envia a análise (PDF, texto ou vídeo) e a ficha é montada a partir dela.</div></div>';
  const invs = (radarDados.investidores || []).filter(i => x.inv[i.id]);
  if (invs.length) h += '<div class="rdd-sec"><h4>Investidores do Radar</h4>' + invs.map(i => {
    const a = x.inv[i.id].actual || {};
    return '<div class="rdd-ev"><div class="per"><span class="rdc-av ' + rdTom(a) + '">' + rdIniciais(i.nome) + '</span> ' + esc(i.nome) + ' <b class="rd-pill rd-' + rdTom(a) + '">' + rdRotulo(a) + '</b></div><div>' + esc(a.nota || '') + '</div></div>';
  }).join('') + '</div>';
  el.innerHTML = h;
  if (typeof fdDesenharFicha === 'function') fdDesenharFicha(x);
  if (typeof rsDesenharFicha === 'function') rsDesenharFicha(x);
}

// ── Análise por horizonte ──
let analiseCarregada = false;
// ── Plano de investimento ──
let anDados = null, anPedido = null, planoCarregado = false;
function obterAnalise() {
  if (anDados) return Promise.resolve(anDados);
  return anPedido ??= fetch('/api/investimentos/analise').then(r => r.json()).then(d => (anDados = d)).finally(() => { anPedido = null; });
}
function carregarPlano() {
  planoCarregado = true;
  obterAnalise().then(renderPlano).catch(e => { planoCarregado = false; errorState('plConteudo', e, carregarPlano, 'Não foi possível carregar o plano'); });
}
// Plano v2: alocacao, limites, aportes, regras e diario de decisoes. Pesos em % das posicoes XTB.
const p2pc = v => (Math.round(v * 10) / 10).toLocaleString('pt-PT') + '%';
const p2data = s => s.split('-').reverse().join('/');
const p2num = s => parseFloat(String(s).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'));
const P2_EST = {ok: ['Cumpre', 'rd-pos'], aviso: ['Perto', 'rd-avi'], viola: ['Não cumpre', 'rd-neg']};
// Dinheiro novo fora da tecnologia e do nucleo baixa cada peso na proporcao do total (precos constantes).
function p2Diluir(d) {
  const T = d.carteira.posicoes.reduce((s, x) => s + x.valor, 0);
  const N = d.realocacao && d.realocacao.fases ? d.realocacao.fases.necessario_fase1 : 0;
  return {T, N, depois: v => v * T / (T + N), precisa: (v, lim) => v <= lim ? 0 : T * (v / lim - 1)};
}
// Meses de aportes para juntar um montante, com o valor temporario ate a data do plano.
function p2MesesPara(valor, ap) {
  let m = 0, s = 0; const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1);
  const lim = ap.temporario ? +ap.temporario.ate.replace('-', '') : 0;
  while (s < valor && m < 120) {
    s += d.getFullYear() * 100 + d.getMonth() + 1 <= lim ? ap.temporario.mensal : ap.mensal; m++;
    if (s < valor) d.setMonth(d.getMonth() + 1);
  }
  return {meses: m, ate: d.toLocaleDateString('pt-PT', {month: '2-digit', year: 'numeric'})};
}
function p2Barra(v, lim) {
  const esc_ = Math.max(lim * 1.6, v, 1), ok = v <= lim;
  return '<div class="rl-bar"><i style="width:' + Math.min(100, v / esc_ * 100).toFixed(1) + '%;background:' + (ok ? 'var(--success)' : 'var(--danger)') + ';"></i><b style="left:' + (lim / esc_ * 100).toFixed(1) + '%;"></b></div>';
}
function p2Ck(est, t, s) {
  return '<div class="p2-rv"><span class="pl-ck"><span class="ic ' + est + '">' + ({ok: '✓', viola: '✕', aviso: '!', manual: '○'}[est]) + '</span></span><div><b>' + t + '</b><div class="q">' + s + '</div></div></div>';
}

function renderPlano(d) {
  const el = document.getElementById('plConteudo');
  const P = d.plano;
  if (!P) { el.innerHTML = '<div class="card" style="padding:18px 20px;color:var(--text-4);font-size:12.5px;">Ainda não há plano definido.</div>'; return; }
  const p = P.plano, al = p.alocacao, c = d.carteira, D = p2Diluir(d), R = P.resumo, e = v => fmtEurVal(v);
  const F = d.realocacao && d.realocacao.fases, CR = d.baldes && d.baldes.crescimento, A0 = P.aportes;
  const prox = (() => { if (!CR) return null; const L = [25000, 50000, 100000, 250000, 500000, 1000000], alvo = L.find(x => x > CR.hoje); if (!alvo) return null;
    let v = CR.hoje, m = 0; const rm = Math.pow(1 + p.objectivo.retorno_alvo, 1 / 12) - 1; while (v < alvo && m < 480) { v = v * (1 + rm) + p.aportes.mensal; m++; }
    const dt = new Date(); dt.setMonth(dt.getMonth() + m); return {alvo, quando: dt.toLocaleDateString('pt-PT', {month: '2-digit', year: 'numeric'})}; })();
  const kpi = (l, v, s, cor) => '<div><div class="cx-lbl">' + l + '</div><div class="cx-v"' + (cor ? ' style="color:' + cor + ';"' : '') + '>' + v + '</div><div class="cx-sub">' + s + '</div></div>';
  let h = '<div class="card pl-card pl-resumo"><div class="cx-head"><div class="card-title">Plano de investimento · versão ' + p.versao + '</div><span>aprovado em ' + p2data(p.aprovado_em) + ' · próxima revisão ' + p2data(p.proxima_revisao) + '</span></div>' +
    '<div class="p2-apk pl-kpis">' +
    kpi('Carteira', CR ? e(CR.hoje) : '—', 'XTB, posições e caixa do plano') +
    kpi('Fase do plano', F ? 'Fase ' + F.fase : '—', F ? (F.fase === 1 ? 'núcleo em ' + p2pc(F.nucleo_pct) + ' (máx. ' + F.nucleo_max + '%): aportes só em acções' : 'aportes ' + F.divisao.nucleo + '% núcleo / ' + F.divisao.individuais + '% acções') : '') +
    kpi('Aportes do ano', A0 ? p2pc(A0.depositado / p.aportes.anual_minimo * 100) : '—', A0 ? e(A0.depositado) + ' de ' + e(p.aportes.anual_minimo) : '', A0 && A0.depositado >= p.aportes.anual_minimo ? 'var(--success)' : null) +
    kpi('Regras', R.viola ? R.viola + ' por cumprir' : 'todas cumpridas', R.aviso + ' perto do limite · ' + R.ok + ' cumprem', R.viola ? 'var(--danger)' : 'var(--success)') +
    kpi('Próximo marco', prox ? e(prox.alvo) : '—', prox ? 'em ' + prox.quando + ' ao retorno alvo' : '') +
    '</div><div class="q" style="margin-top:10px;">' + esc(p.principio) + '</div></div>';
  h += plBloco(1, 'Onde estou', 'alocação, limites e aportes de hoje');

  if (c.disponivel && al.nucleo_max_pct != null) {
    const seg = (cls, v, t) => v > 0.05 ? '<i class="' + cls + '" style="width:' + v + '%;" title="' + t + ' ' + p2pc(v) + '">' + (v >= 7 ? p2pc(v) : '') + '</i>' : '';
    const nuD = D.depois(c.nucleo_pct), teD = D.depois(c.tematico_pct);
    h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Alocação · hoje vs plano</div><span>' + e(D.T) + ' em posições · a liquidez XTB fica fora</span></div>' +
      '<div class="p2-al"><span class="l">Hoje</span><div class="p2-stk">' + seg('nu', c.nucleo_pct, 'Núcleo') + seg('te', c.tematico_pct, 'Temáticos') + seg('in', c.individual_pct, 'Acções individuais') + '</div>' +
      (D.N > 0 ? '<span class="l">Depois da fase 1</span><div class="p2-stk">' + seg('nu', nuD, 'Núcleo') + seg('te', teD, 'Temáticos') + seg('in', 100 - nuD - teD, 'Acções individuais') + '</div>' : '') +
      '<span class="l">Plano</span><div class="p2-stk">' + seg('nu', al.nucleo_max_pct, 'Núcleo') + seg('in', al.satelite_alvo_pct, 'Acções individuais') + '</div></div>' +
      '<div class="cx-leg" style="margin-top:10px;"><span><b style="background:#10b981"></b>Núcleo S&amp;P 500 e ETF globais · máx. ' + al.nucleo_max_pct + '%</span><span><b style="background:#f59e0b"></b>Temáticos · sem aportes, diluem-se</span><span><b style="background:#6366f1"></b>Acções individuais · alvo ' + al.satelite_alvo_pct + '%, máx. ' + al.max_empresas + ' empresas</span></div>' +
      (D.N > 0 ? '<div class="cx-alert dash">Fase 1: <b>' + e(D.N) + '</b> em acções individuais fora da tecnologia levam o núcleo a ' + al.nucleo_max_pct + '%. Os temáticos ficam em ' + p2pc(teD) + ': só chegam ao alvo com a fase 2 e o tempo.</div>' : '') + '</div>';
  }

  const lims = P.verificacoes.filter(v => /^Empresa|^Tema|^Tecnologia|^Número/.test(v.regra));
  h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Limites de risco</div><span>empresas contadas por transparência (o que vem dentro dos ETF)</span></div><div class="p2-lims">' +
    lims.map(v => {
      const n = p2num(v.valor), lim = p2num(v.limite), emp = /^Número/.test(v.regra), dp = D.depois(n);
      return '<div class="p2-lim"><div class="h"><span>' + esc(v.regra.replace('Empresa: ', '').replace(' (estimada)', '').replace('Tema: ', 'Tema ')) + '</span><span class="rd-pill ' + P2_EST[v.estado][1] + '">' + P2_EST[v.estado][0] + '</span></div>' +
        '<div class="v"><b style="color:' + (v.estado === 'viola' ? 'var(--danger)' : 'var(--text-1)') + ';">' + esc(v.valor) + '</b><span>' + esc(v.limite.replace(' por transparência', '')) + '</span></div>' +
        (emp ? '<div class="p2-slots">' + Array.from({length: lim}, (_, i) => '<i' + (i < n ? ' class="on"' : '') + '></i>').join('') + '</div>' : p2Barra(n, lim)) +
        '<div class="q">' + (emp ? Math.max(0, lim - n) + ' lugares livres para fichas novas' : (v.nota ? esc(v.nota) + (D.N > 0 ? ' · ' : '') : '') + (D.N > 0 ? 'depois da fase 1: <b style="color:' + (dp <= lim ? 'var(--success)' : 'var(--danger)') + ';">' + p2pc(dp) + '</b>' : '')) + '</div></div>';
    }).join('') + '</div></div>';

  const ap = p.aportes, A = P.aportes;
  if (A) {
    const meses = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    const porMes = {}; A.meses.forEach(x => { porMes[x.mes] = x.valor; });
    const mensal = ap.temporario && A.ano * 100 + A.mes <= +ap.temporario.ate.replace('-', '') ? ap.temporario.mensal : ap.mensal;
    const falta = Math.max(0, ap.anual_minimo - A.depositado), resto = 13 - A.mes, comRitmo = A.depositado + resto * mensal;
    const maxV = Math.max(mensal, ...A.meses.map(x => x.valor));
    h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Aportes de ' + A.ano + '</div><span>depósitos na XTB · mínimo ' + e(ap.anual_minimo) + '/ano' + (ap.temporario ? ' · ' + e(ap.temporario.mensal) + '/mês até ' + p2data(ap.temporario.ate) + ' (' + esc(ap.temporario.fonte) + ')' : '') + '</span></div>' +
      '<div class="p2-apk"><div><div class="cx-lbl">Depositado</div><div class="cx-v">' + e(A.depositado) + '</div><div class="cx-sub">' + p2pc(A.depositado / ap.anual_minimo * 100) + ' do mínimo anual</div></div>' +
      '<div><div class="cx-lbl">Falta até 31/12</div><div class="cx-v" style="color:' + (falta > 0 ? 'var(--danger)' : 'var(--success)') + ';">' + e(falta) + '</div><div class="cx-sub">' + (falta > 0 ? e(falta / resto) + '/mês ' + (resto === 1 ? 'no mês que resta' : 'nos ' + resto + ' meses que restam') : 'mínimo do ano cumprido') + '</div></div>' +
      '<div><div class="cx-lbl">Ao ritmo do plano</div><div class="cx-v" style="color:' + (comRitmo >= ap.anual_minimo ? 'var(--success)' : 'var(--warning)') + ';">' + e(comRitmo) + '</div><div class="cx-sub">' + resto + ' × ' + e(mensal) + (comRitmo < ap.anual_minimo ? ' · ficam ' + e(ap.anual_minimo - comRitmo) + ' por cumprir' : '') + '</div></div></div>' +
      '<div class="p2-mes">' + meses.map((n, i) => {
        const v = porMes[i + 1] || 0, fut = i + 1 >= A.mes;
        return '<div class="' + (fut ? 'fut' : v ? '' : 'zero') + '"><div class="col"><i style="height:' + (v / maxV * 100).toFixed(1) + '%;"></i>' + (fut && !v ? '<s style="height:' + (mensal / maxV * 100).toFixed(1) + '%;"></s>' : '') + '</div><div class="v">' + (v ? Math.round(v).toLocaleString('pt-PT') : fut ? '' : '0') + '</div><div class="m">' + n + '</div></div>';
      }).join('') + '</div>' +
      '<div class="cx-leg" style="margin-top:8px;"><span><b style="background:var(--accent)"></b>Depositado</span><span><b style="border:1px dashed var(--text-3);background:none"></b>Previsto pelo plano</span>' + (A.extracto_ate ? '<span>extracto XTB importado até ' + p2data(A.extracto_ate) + '</span>' : '') + '</div>' +
      '<div class="cx-alert gold"><b>Meses sem rendimento suficiente.</b> ' + esc(ap.fonte_defice) + '</div></div>';
  }

  h += '<div id="rvSec"></div>';
  h += plBloco(2, 'Para onde vou', 'a carteira nos próximos anos, com os aportes do plano') + plFuturo(d, p, F, e);
  h += plBloco(3, 'O que fazer este mês', 'aporte, empresas em nível de compra e estado técnico') + '<div id="plMes"><div class="card pl-card q">A carregar níveis e gráficos…</div></div>';
  h += '<details class="pl-det"' + (P2_DECIDIR ? ' open' : '') + '><summary>' + plBloco(4, 'Regras e registo', 'regras do plano, diário de decisões, compras passadas, reserva e crédito', true) + '</summary>';
  h += '<div style="margin-bottom:10px;"><div class="q" style="margin:0 4px 8px;">' + esc(al.transicao || '') + '</div></div>';
  const lst = (t, arr) => '<div class="card pl-card"><div class="card-title">' + t + '</div><ol class="p2-ol">' + arr.map(x => '<li>' + esc(x) + '</li>').join('') + '</ol></div>';
  h += '<div class="pl-grid" style="grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));">' + lst('Antes de comprar', p.entrada) + lst('Quando vender', p.saida) + lst('Comportamento', p.comportamento) + '</div>';

  h += '<div class="card pl-card" id="p2Diario"><div class="cx-head"><div class="card-title">Diário de decisões</div><span>cada compra, venda ou excepção fica escrita, com a razão numa frase</span></div>' +
    '<form class="p2-form" onsubmit="p2Registar(event)"><select id="dTipo"><option value="compra">Compra</option><option value="venda">Venda</option><option value="excepcao">Excepção</option></select>' +
    '<input id="dTicker" placeholder="Empresa ou ETF (ex.: V)" maxlength="20" required><input id="dValor" type="number" min="0" step="0.01" placeholder="Valor (€)">' +
    '<input id="dRazao" class="w" placeholder="Razão da decisão, numa frase" minlength="10" maxlength="400" required><button class="btn btn-primary btn-sm" type="submit">Registar</button></form>' +
    '<div class="cx-sub" id="dMsg" style="margin:6px 0 12px;">Ao registar, a app verifica a ficha e os limites e marca a ordem para daqui a 72 horas. Quando a compra ou venda aparecer no extracto XTB importado, a decisão passa a executada.</div>' +
    '<div id="dLista"><div class="cx-sub">A carregar…</div></div></div>';
  h += '<div id="avSec"></div>';

  const O = d.baldes && d.baldes.oportunidades;
  h += '<div class="pl-grid" style="grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr));">' +
    (O ? '<div class="card pl-card"><div class="card-title">Reserva para oportunidades</div><div class="pl-tags"><span>' + e(O.hoje) + ' hoje</span><span>' + Math.round(100 / O.max_pct) + ' tranches de ' + e(O.tranche) + '</span><span>parada custa ≈ ' + e(O.custo_mensal) + '/mês</span></div>' +
      '<div class="pl-txt"><b>Bolsa.</b> ' + esc(O.bolsa) + '</div><div class="pl-txt"><b>Imobiliário.</b> ' + esc(O.imobiliario) + '</div><div class="pl-txt">' + esc(O.regra) + '</div></div>' : '') +
    '<div class="card pl-card"><div class="card-title">Crédito e revisão</div><div class="pl-tags"><span>' + e(p.credito.total) + '</span><span>' + String(p.credito.taxa_pct).replace('.', ',') + '% fixa até ' + p2data(p.credito.taxa_fixa_ate) + '</span><span>revisão Nov-Dez</span></div>' +
      '<div class="pl-txt">' + esc(p.revisao) + '</div><div class="pl-txt"><a href="/objetivos" style="color:var(--accent-ink);font-weight:600;">Projecção do objectivo no Objectivo</a></div></div></div>';
  h += '</details>';
  h += '<div style="font-size:11px;color:var(--text-4);margin:8px 4px 10px;line-height:1.6;">Plano em docs/plano_investimento.json, carregado com scripts/plano.py. "Depois da fase 1" assume preços constantes. Não constitui aconselhamento financeiro.</div>';
  el.innerHTML = h;
  p2CarregarDiario(p);
  rvRender('rvSec'); avRender('avSec');
  plCarregarMes(d, p, F);
}

function plBloco(n, t, s, sumario) {
  return '<div class="pl-bloco' + (sumario ? ' sum' : '') + '"><span class="n">' + n + '</span><b>' + t + '</b><span class="q">' + s + '</span></div>';
}

// Bloco 2: projeccao da carteira (Monte Carlo do backend) e as datas do plano.
function plFuturo(d, p, F, e) {
  const CR = d.baldes && d.baldes.crescimento;
  if (!CR || !CR.horizontes) return '<div class="card pl-card q">Sem dados para projectar.</div>';
  const H = CR.horizontes, rA = H[0].cenarios[0].retorno, rB = H[0].cenarios[1].retorno, pc = v => String(v).replace('.', ',') + '%';
  let h = '<div class="card pl-card"><div class="cx-head"><div class="card-title">Projecção da carteira</div><span>' + e(CR.hoje) + ' hoje + ' + e(p.aportes.mensal) + '/mês · ' + pc(CR.vol) + ' de volatilidade · 1.000 simulações</span></div>' +
    '<table class="table pl-proj"><thead><tr><th>Quando</th><th class="r">Investido</th><th class="r">Retorno alvo ' + pc(rA) + '</th><th class="r">Média histórica ' + pc(rB) + '</th><th class="r">Prob. de perder</th></tr></thead><tbody>' +
    H.map(x => { const a = x.cenarios[0], b = x.cenarios[1];
      return '<tr' + (/taxa fixa/.test(x.rotulo) ? ' class="pl-fixa"' : '') + '><td>' + esc(x.rotulo) + '</td><td class="r num">' + e(a.aportado) + '</td>' +
        '<td class="r num"><b>' + e(a.p50) + '</b><div class="q">' + e(a.p10) + ' a ' + e(a.p90) + '</div>' + (x.meses >= 120 ? '<div class="q">em euros de hoje: ' + e(a.p50_real) + '</div>' : '') + '</td><td class="r num"><b>' + e(b.p50) + '</b><div class="q">' + e(b.p10) + ' a ' + e(b.p90) + '</div></td>' +
        '<td class="r num">' + pc(b.prob_perda) + '</td></tr>'; }).join('') + '</tbody></table>' +
    '<div class="q" style="margin-top:6px;">Valor mediano a negrito; por baixo, o intervalo em que caem 80% das simulações e, a partir de 10 anos, o mediano em euros de hoje (descontada a inflação do plano). A probabilidade de perder (valor abaixo do investido) usa a média histórica. Usa o aporte base de ' + e(p.aportes.mensal) + '/mês' + (p.aportes.temporario ? ' (os ' + e(p.aportes.temporario.mensal) + '/mês até ' + p2data(p.aportes.temporario.ate) + ' ficam como margem)' : '') + '.</div></div>';
  const datas = [];
  if (F && F.fase === 1 && F.meses_fase1 != null) { const dt = new Date(); dt.setMonth(dt.getMonth() + F.meses_fase1); datas.push(['Fim da Fase 1', dt.toLocaleDateString('pt-PT', {month: '2-digit', year: 'numeric'}), 'o núcleo desce a ' + F.nucleo_max + '% com ' + e(F.necessario_fase1) + ' em acções (' + F.meses_fase1 + ' meses de aportes, a preços constantes)']); }
  else if (F) datas.push(['Fase 2', 'em curso', 'cada aporte: ' + F.divisao.nucleo + '% S&P 500 e ' + F.divisao.individuais + '% acções']);
  const nEmp = (d.plano.verificacoes.find(v => /^Número/.test(v.regra)) || {});
  if (nEmp.valor) datas.push(['Empresas na carteira', esc(nEmp.valor) + ' de ' + esc(String(nEmp.limite).replace(/[^\d]/g, '')), 'lugares livres para fichas novas na zona de compra']);
  if (p.credito) datas.push(['Fim da taxa fixa', p2data(p.credito.taxa_fixa_ate), 'decidir entre amortizar e investir: ver o cartão no Património']);
  datas.push(['Independência', 'ver Objectivo', '<a href="/objetivos" style="color:var(--accent-ink);font-weight:600;">data em intervalo e alavancas</a>']);
  h += '<div class="card pl-card"><div class="card-title">Datas do plano</div>' + datas.map(x => '<div class="an-row"><span>' + x[0] + '<div class="q">' + x[2] + '</div></span><b>' + x[1] + '</b></div>').join('') + '</div>';
  return h;
}

// Bloco 3: o aporte do mes e as empresas em nivel de compra (com o estado das medias de 50/100/200 dias).
const PL_TEC = {acima: 'acima das médias', misto: 'entre as médias', abaixo: 'abaixo das três médias', 'a recuperar': 'a recuperar a média de 50'};
function plCarregarMes(d, p, F) {
  const el = document.getElementById('plMes'), R = d.realocacao || {}, PA = R.proximo_aporte, e = v => fmtEurVal(v);
  const fichas = new Map((R.satelite || []).map(f => [f.ticker, f]));
  fetch('/api/investimentos/fundamentais').then(r => r.json()).then(fd => {
    const em = Object.entries(fd.empresas || {}).filter(([, x]) => x.avaliacao && x.avaliacao.niveis && x.avaliacao.niveis.elegivel)
      .map(([t, x]) => ({t, A: x.avaliacao, N: x.avaliacao.niveis, f: fichas.get(t)}))
      .sort((a, b) => b.N.actual - a.N.actual || (a.N.distancia_proximo ?? 9) - (b.N.distancia_proximo ?? 9));
    const dentro = em.filter(x => x.N.actual > 0), perto = em.filter(x => x.N.actual === 0 && x.N.distancia_proximo != null && x.N.distancia_proximo > -0.12).slice(0, 5);
    let h = '<div class="card pl-card"><div class="card-title">Aporte deste mês</div>' +
      (PA ? '<div class="an-row"><span>' + e(PA.valor) + (F ? ' · Fase ' + F.fase : '') + '<div class="q">' + (PA.liquidez ? esc(PA.nota || '') : 'destino possível pelas regras de entrada: ' + PA.destino.map(esc).join(', ')) + '</div></span><b>' + (PA.liquidez ? 'fica em liquidez' : PA.destino.length + ' elegível' + (PA.destino.length > 1 ? 'is' : '')) + '</b></div>' : '<div class="q">Sem proposta de aporte.</div>') +
      '<div class="q" style="margin-top:6px;">Antes da ordem: ficha actualizada, limites cumpridos, a razão numa frase no Diário e 72 horas de espera.</div></div>';
    const linha = x => {
      const f = x.f, blq = f && f.bloqueio;
      return '<div class="an-row" id="plm-' + esc(x.t) + '"><span><a href="/pesquisa#ob-' + encodeURIComponent(x.t) + '" style="font-weight:600;color:var(--accent-ink);">' + esc(x.t) + '</a> · nível ' + x.N.actual + ' de ' + x.N.niveis.length +
        ' · qualidade ' + (x.A.qualidade.score ?? '—') + '<div class="q">' + (x.N.proximo ? 'próximo nível ' + fdPsPl(x.N.distancia_proximo) + ' face ao preço' : 'todos os níveis atingidos') + (blq ? ' · <span class="cx-neg">' + esc(blq) + '</span>' : '') +
        (x.A.ciclica && x.A.ciclica.pico ? ' · cíclica em pico' : '') + ' · <span class="pl-tec">técnico a carregar…</span></div></span><b class="' + (x.N.actual && !blq ? 'cx-pos' : '') + '">' + (x.N.actual ? (blq ? 'bloqueada' : 'em zona de compra') : 'a ' + fdPsPl(-x.N.distancia_proximo) + ' do 1.º nível') + '</b></div>';
    };
    h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Empresas em nível de compra</div><span>níveis pela qualidade e volatilidade · mínimo 30% abaixo do valor justo</span></div>' +
      (dentro.length ? dentro.map(linha).join('') : '<div class="q">Nenhuma empresa está hoje num nível de compra.</div>') +
      (perto.length ? '<div class="pq-sub" style="margin-top:12px;">Mais perto do 1.º nível</div>' + perto.map(linha).join('') : '') + '</div>';
    el.innerHTML = h;
    [...dentro, ...perto].forEach(x => fetch('/api/investimentos/tecnico/' + encodeURIComponent(x.t) + '?niveis=' + x.N.niveis.map(n => n.preco.toFixed(4)).join(','))
      .then(r => r.json()).then(t => { const s = document.querySelector('#plm-' + CSS.escape(x.t) + ' .pl-tec'); if (s) s.innerHTML = t.erro ? 'sem gráfico' : (PL_TEC[t.estado] || '—') + (t.entrada_hoje ? ' · <b class="cx-pos">ponto de entrada hoje</b>' : ''); }).catch(() => {}));
  }).catch(() => { el.innerHTML = '<div class="card pl-card q">Não foi possível carregar os níveis de compra.</div>'; });
}
const fdPsPl = v => v == null ? '—' : (v > 0 ? '+' : '') + (v * 100).toLocaleString('pt-PT', {maximumFractionDigits: 1}) + '%';

const P2_TIPO = {compra: 'Compra', venda: 'Venda', excepcao: 'Excepção'};
const P2_ESTD = {pendente: ['Pendente', 'rd-avi'], executada: ['Executada', 'rd-pos'], cancelada: ['Cancelada', 'rd-cin']};
let p2Plano = null;
// Empresa vinda da Pesquisa (Registar decisao): lida antes de a aba reescrever o endereco.
let P2_DECIDIR = new URLSearchParams(location.search).get('decidir');
function p2CarregarDiario(p) {
  if (p) p2Plano = p;
  fetch('/api/investimentos/decisoes').then(r => r.json()).then(r => p2Diario(r.decisoes || []))
    .catch(e => errorState('dLista', e, () => p2CarregarDiario(), 'Não foi possível carregar o diário'));
}
function p2Diario(lista) {
  const e = v => fmtEurVal(v), agora = new Date();
  const hist = ((p2Plano && p2Plano.historico) || []).slice().reverse();
  const dt = s => p2data(s.slice(0, 10)) + (s.length > 10 ? ' ' + s.slice(11, 16) : '');
  const linhas = lista.map(x => {
    const v = x.verificacao || {}, falta = x.estado === 'pendente' ? new Date(x.ordem_apos) - agora : 0;
    return '<tr><td>' + dt(x.criada_em) + '</td><td><b>' + P2_TIPO[x.tipo] + ' ' + esc(x.ticker) + '</b>' + (x.valor ? '<div class="q">' + e(x.valor) + '</div>' : '') + '</td>' +
      '<td>' + esc(x.razao) + (x.nota ? '<div class="q">' + esc(x.nota) + '</div>' : '') + '</td>' +
      '<td class="r">' + (v.estado ? '<span class="rd-pill ' + P2_EST[v.estado][1] + '" title="' + esc((v.itens || []).join(' ')) + '">' + (v.estado === 'ok' ? 'Cumpre' : v.estado === 'aviso' ? 'Atenção' : 'Fora do plano') + '</span><div class="q" style="max-width:240px;margin-left:auto;">' + esc((v.itens || []).join(' ')) + '</div>' : '—') + '</td>' +
      '<td class="r"><span class="rd-pill ' + P2_ESTD[x.estado][1] + '">' + P2_ESTD[x.estado][0] + '</span>' +
        (x.estado === 'pendente' ? '<div class="q">' + (falta > 0 ? 'ordem a partir de ' + dt(x.ordem_apos) : 'pode dar a ordem') + '</div><div style="margin-top:4px;white-space:nowrap;"><button class="btn btn-ghost btn-sm" onclick="p2Estado(' + x.id + ',\'executada\')">Executada</button><button class="btn btn-ghost btn-sm" onclick="p2Estado(' + x.id + ',\'cancelada\')">Cancelar</button></div>' :
          x.executada_em ? '<div class="q">' + p2data(x.executada_em) + '</div>' : '') + '</td></tr>';
  });
  const planos = hist.map((x, i) => '<tr><td>' + p2data(x.aprovado_em) + '</td><td><b>Plano v' + x.versao + '</b></td><td>' + esc(x.motivo || 'Primeira versão do plano.') + '</td><td class="r">—</td><td class="r"><span class="rd-pill ' + (i === 0 ? 'rd-pos">Em vigor' : 'rd-cin">Substituído') + '</span></td></tr>');
  const dec = P2_DECIDIR, tk = document.getElementById('dTicker');
  if (dec && tk && !tk.value) { P2_DECIDIR = null; tk.value = dec; document.getElementById('p2Diario').scrollIntoView({block: 'start'}); document.getElementById('dRazao').focus(); }
  document.getElementById('dLista').innerHTML = '<div class="cx-wrap"><table class="cx-table" style="min-width:720px;"><thead><tr><th>Data</th><th>Decisão</th><th>Razão</th><th class="r">Plano</th><th class="r">Estado</th></tr></thead><tbody>' +
    linhas.join('') + planos.join('') + '</tbody></table></div>' +
    (lista.length ? '' : '<div class="cx-alert dash">Ainda não há compras ou vendas registadas.</div>');
}
function p2Registar(ev) {
  ev.preventDefault();
  const msg = document.getElementById('dMsg'), btn = ev.target.querySelector('button');
  const b = {tipo: document.getElementById('dTipo').value, ticker: document.getElementById('dTicker').value, valor: document.getElementById('dValor').value || null, razao: document.getElementById('dRazao').value};
  btn.disabled = true;
  fetch('/api/investimentos/decisoes', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(b)})
    .then(r => r.json().then(j => ({ok: r.ok, j})))
    .then(({ok, j}) => {
      if (!ok) { msg.innerHTML = '<span style="color:var(--danger);">' + esc(j.erro || 'Erro ao registar') + '</span>'; return; }
      const v = j.verificacao;
      msg.innerHTML = '<span style="color:' + (v.estado === 'ok' ? 'var(--success)' : v.estado === 'aviso' ? 'var(--warning)' : 'var(--danger)') + ';font-weight:600;">Registada. ' + esc(v.itens.join(' ')) + '</span> A ordem fica para daqui a 72 horas.';
      ev.target.reset(); p2CarregarDiario();
    })
    .catch(() => { msg.innerHTML = '<span style="color:var(--danger);">Erro de ligação.</span>'; })
    .finally(() => { btn.disabled = false; });
}
function p2Estado(id, estado) {
  if (estado === 'cancelada' && !confirm('Cancelar esta decisão?')) return;
  fetch('/api/investimentos/decisoes/' + id, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({estado})})
    .then(r => { if (!r.ok) throw new Error(); p2CarregarDiario(); })
    .catch(() => alert('Não foi possível actualizar a decisão.'));
}

// Projeccao unica do objectivo (pagina Objectivo).
function plProjeccao(d) {
  const P = d.plano;
  if (!P) return '';
  const p = P.plano, pr = P.projeccao, o = p.objectivo, e = v => fmtEurVal(v);
  let h = '';
  const c14 = pr.cenarios[0], cm = pr.cenarios[1], pct = Math.min(100, c14.cobre_mensal / pr.alvo_mensal * 100);
  h += '<div class="card pl-card"><div class="card-title">Projecção do objectivo · onde levam as regras actuais</div>' +
    '<div style="font-size:11.5px;color:var(--text-4);margin:2px 0 14px;">Capital de hoje (' + e(pr.capital_hoje) + ') + ' + e(p.aportes.anual_minimo) + '/ano durante ' + pr.anos + ' anos. Valores mensais a preços de hoje; retirada de ' + (o.taxa_retirada * 100) + '%/ano.</div>' +
    '<div class="pl-meter"><div class="bar"><i style="width:' + pct.toFixed(1) + '%;"></i></div><div class="lb"><span>Cobre <b>' + e(c14.cobre_mensal) + '/mês</b> a ' + c14.retorno + '%</span><span>alvo ' + e(pr.alvo_mensal) + '/mês</span></div></div>' +
    '<div class="rdd-kv" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin-top:14px;">' +
      '<div><div class="l">Capital alvo em ' + o.ano_alvo + '</div><div class="v">' + e(pr.alvo_capital_nominal) + '</div><div class="q">' + e(pr.alvo_capital_real) + ' a preços de hoje</div></div>' +
      '<div><div class="l">Capital a ' + c14.retorno + '%</div><div class="v">' + e(c14.capital) + '</div><div class="q">cobre ' + e(c14.cobre_mensal) + '/mês</div></div>' +
      '<div><div class="l">Capital a ' + cm.retorno + '% (carteira modelo)</div><div class="v">' + e(cm.capital) + '</div><div class="q">cobre ' + e(cm.cobre_mensal) + '/mês</div></div>' +
    '</div>' +
    '<div class="pl-gap"><b>Para fechar o défice</b> (uma das alavancas, ou uma combinação):<ul class="pl-list">' +
      '<li>Aportar <b>' + e(pr.aporte_mensal_necessario) + '/mês</b> em vez de ' + e(p.aportes.mensal) + ', mantendo ' + c14.retorno + '%.</li>' +
      '<li>Ou obter <b>' + String(pr.retorno_necessario).replace('.', ',') + '%/ano</b> com ' + e(p.aportes.mensal) + '/mês.</li>' +
      (pr.cobre_com_reserva ? '<li>Com a reserva de oportunidades investida já a ' + c14.retorno + '%, a cobertura sobe para ' + e(pr.cobre_com_reserva) + '/mês (capital emprestado a ' + String(p.credito.taxa_pct).replace('.', ',') + '%).</li>' : '') +
      '<li>Rendimento de outras fontes (imobiliário, Somnium) entra como aporte extra ou reduz a despesa a cobrir.</li>' +
    '</ul></div></div>';

  return h;
}
// Lista de verificacao do plano para uma empresa do Radar (painel lateral).
function plChecklist(e) {
  const pl = radarDados && radarDados.plano;
  if (!pl) return '';
  const al = pl.alocacao, o = e.observacao, c = e.cotacao;
  const temas = Object.values(al.temas || {}).filter(t => (e.xtb || []).some(x => t.ativos.includes(x)));
  const item = (est, txt) => '<div class="pl-ck"><span class="ic ' + est + '">' + ({ok: '✓', viola: '✕', aviso: '!', manual: '○'}[est]) + '</span><span>' + txt + '</span></div>';
  let h = '';
  if (!o || !o.valor_justo) h += item('viola', 'Sem ficha de análise com valor justo: não se compra.');
  else {
    const desc = c ? (1 - c.preco / o.valor_justo) * 100 : null;
    h += item('ok', 'Tem ficha com valor justo (' + rdPreco(o.valor_justo, e.moeda) + ').');
    if (e.tu) h += item(desc != null && desc > 0 ? 'ok' : 'viola', 'Reforço: preço abaixo do valor justo' + (desc != null ? ' (' + (desc >= 0 ? desc.toFixed(0) + '% abaixo' : Math.abs(desc).toFixed(0) + '% acima') + ')' : '') + '.');
    else h += item(desc != null && desc >= 30 ? 'ok' : 'viola', 'Posição nova: zona de compra, pelo menos 30% abaixo do valor justo' + (desc != null ? ' (está ' + (desc >= 0 ? desc.toFixed(0) + '% abaixo' : Math.abs(desc).toFixed(0) + '% acima') + ')' : '') + '.');
  }
  if (e.tu) h += item(e.tu.peso >= al.max_por_empresa_pct ? 'viola' : e.tu.peso >= al.max_por_empresa_pct * 0.9 ? 'aviso' : 'ok', 'Peso actual ' + rdPc(e.tu.peso) + ' de máx. ' + al.max_por_empresa_pct + '% por empresa.');
  if (temas.length) h += item('aviso', 'Conta para o tema ' + temas.map(t => t.nome).join(', ') + ' (máx. ' + al.max_por_tema_pct + '%); ver o cumprimento no Plano.');
  h += item('manual', 'O Radar informa, não decide: a razão da compra tem de ser tua, escrita numa frase.');
  h += item('manual', 'Esperar 72 horas entre a decisão e a ordem.');
  return '<div class="rdd-sec"><h4>Antes de comprar (plano)</h4>' + h + '</div>';
}

function carregarAnalise() {
  analiseCarregada = true;
  obterAnalise().then(renderRealocacao)
    .catch(e => { analiseCarregada = false; errorState('anConteudo', e, carregarAnalise, 'Não foi possível carregar a análise'); });
}
// Posicoes, candidatas e temas cruzados com as fichas de observacao e o Radar de investidores.
function anContexto(d) {
  const e = v => fmtEurVal(v);
  const corTom = {pos: 'var(--success)', neu: 'var(--accent-ink)', avi: 'var(--warning)', neg: 'var(--danger)', cin: 'var(--text-4)'};
  const tomInv = i => i.tipo === 'mencao' ? ({positivo: 'pos', risco: 'neg'}[i.tom] || 'cin') : i.tipo === 'saida' ? 'neg' : i.tipo === 'estudo' ? 'cin' : ({reforcar: 'pos', nova: 'pos', cautela: 'avi', reduzir: 'avi'}[i.postura] || 'neu');
  const rotInv = i => i.tipo === 'mencao' ? ({positivo: 'Menção +', risco: 'Risco'}[i.tom] || 'Menção') : ({reforcar: 'Reforçar', nova: 'Nova', manter: 'Manter', cautela: 'Cautela', reduzir: 'Reduziu', vendida: 'Vendida', estudo: 'Estudo'}[i.postura] || 'Vendida');
  const fichaTxt = f => !f ? '' : f.estado === 'zona_compra' ? 'Zona de compra' : f.estado === 'abaixo_valor_justo' ? Math.abs(f.desconto_pct).toFixed(0) + '% abaixo do valor justo' : f.estado === 'acima_valor_justo' ? Math.abs(f.desconto_pct).toFixed(0) + '% acima do valor justo' : f.estado === 'sem_valor_justo' ? 'Sem valor justo' : 'Sem cotação';
  let h = '';
  const pc = d.posicoes_contexto || [];
  if (pc.length) {
    h += '<div class="card" style="padding:16px 18px;margin-bottom:14px;"><div class="card-title" style="margin-bottom:4px;">As tuas acções individuais à luz das análises</div>' +
      '<div style="font-size:11.5px;color:var(--text-4);margin-bottom:12px;">Cruzamento com as fichas de observação e as cartas dos investidores do Radar. Clica para ver o detalhe.</div><div class="rdc-grid">' +
      pc.map(p => '<div class="rdc"' + (p.radar ? ' onclick="rdAbrir(\'' + esc(p.radar) + '\')"' : ' style="cursor:default;"') + '>' +
        '<div class="rdc-h"><div><div class="rdc-tk">' + esc(p.radar || p.ticker) + '</div><div class="rdc-nm">' + esc(p.nome) + '</div></div>' +
        '<div class="rdc-px"><b>' + p.peso.toLocaleString('pt-PT') + '%</b><span style="color:var(--text-4);">' + e(p.valor) + '</span></div></div>' +
        '<div class="rdc-sig ' + p.tom + '"><i></i><span>' + esc(p.leitura) + '</span></div>' +
        (p.investidores.length ? '<div class="rdc-invs">' + p.investidores.map(i => '<div class="rdc-inv"><span class="rdc-av ' + tomInv(i) + '">' + esc(i.nome.slice(0, 2).toUpperCase()) + '</span><span><span class="n">' + esc(i.nome) + '</span> <span class="s">· ' + rotInv(i) + '</span></span><span class="p">' + (i.peso != null ? i.peso.toLocaleString('pt-PT') + '%' : '') + '</span></div>').join('') + '</div>' : '') +
        (p.ficha ? '<div class="rdc-f"><span>Ficha JF: <b style="color:' + (p.ficha.estado === 'acima_valor_justo' ? 'var(--danger)' : p.ficha.estado === 'zona_compra' ? 'var(--success)' : 'var(--warning)') + ';">' + fichaTxt(p.ficha) + '</b></span></div>' : '') +
        '</div>').join('') + '</div></div>';
  }
  const cd = d.candidatas || [];
  if (cd.length) {
    h += '<div class="card" style="padding:16px 18px;margin-bottom:14px;"><div class="card-title" style="margin-bottom:4px;">Empresas que os investidores favorecem e tu não tens</div>' +
      (d.condicao_candidatas.length ? '<div class="rdc-sig avi" style="margin:8px 0 12px;"><i></i><span>Só para acompanhar: ' + esc(d.condicao_candidatas.join('; ')) + '.</span></div>' : '<div style="height:8px;"></div>') +
      cd.map(c => '<div class="an-row" style="cursor:pointer;align-items:flex-start;" onclick="rdAbrir(\'' + esc(c.ticker) + '\')"><span><b>' + esc(c.ticker) + '</b> <span style="color:var(--text-4);">' + esc(c.nome) + '</span>' +
        '<div style="font-size:11.5px;color:var(--text-3);margin-top:2px;">' + (c.reforco.length ? esc(c.reforco.join(' e ')) + ' quer reforçar · ' : '') + 'a favor: ' + esc(c.favor.join(', ') || '—') + (c.contra.length ? ' · reservas: ' + esc(c.contra.join(', ')) : '') + '</div></span>' +
        '<span style="font-size:11.5px;white-space:nowrap;color:' + (!c.ficha ? 'var(--text-4)' : c.ficha.estado === 'acima_valor_justo' ? 'var(--danger)' : c.ficha.estado === 'zona_compra' ? 'var(--success)' : 'var(--warning)') + ';">' + (c.ficha ? fichaTxt(c.ficha) : 'sem ficha') + '</span></div>').join('') + '</div>';
  }
  const tm = d.temas_carteira || [];
  if (tm.length) {
    const lab = {consenso: ['Consenso', 'rd-pos'], divergencia: ['Divergência', 'rd-avi'], uma_voz: ['Uma voz', 'rd-cin']};
    const tomTema = {alerta: 'neg', oportunidade: 'pos', justifica_se: 'pos', contradicao: 'avi', ceptico_do_alarmismo: 'neu', caso_a_caso: 'neu', optimizar: 'neu', ignorar_o_incontrolavel: 'cin', comprar: 'neu', arrendar: 'neu', priorizar: 'avi', paciencia: 'pos'};
    h += '<div class="card" style="padding:16px 18px;margin-bottom:14px;"><div class="card-title" style="margin-bottom:4px;">Temas de mercado que tocam a tua carteira</div>' +
      '<div style="font-size:11.5px;color:var(--text-4);margin-bottom:10px;">Peso da carteira XTB exposto a cada tema e posição de cada investidor. O detalhe está no Radar, em Temas de mercado.</div>' +
      tm.map(t => '<div class="an-row" style="align-items:flex-start;"><span style="min-width:0;"><b>' + esc(t.titulo) + '</b> <span class="rd-pill ' + lab[t.leitura][1] + '">' + lab[t.leitura][0] + '</span>' +
        '<div style="font-size:11.5px;color:var(--text-3);margin-top:3px;">' + t.vozes.map(v => '<span style="color:' + corTom[tomTema[v.postura] || 'neu'] + ';font-weight:600;">' + esc(v.nome) + '</span>').join(' · ') +
        ' · ' + t.tocam.map(x => esc(x.ticker.replace(/\.(US|DE|NL|PT)$/, '')) + ' ' + x.peso.toLocaleString('pt-PT') + '%').join(', ') + '</div></span>' +
        '<b style="white-space:nowrap;">' + t.peso_total.toLocaleString('pt-PT') + '%</b></div>').join('') + '</div>';
  }
  return h;
}
// Investimentos > Realocacao: proximo aporte, fichas por via, o que os aportes corrigem, revisao anual e reserva.
function renderRealocacao(d) {
  const el = document.getElementById('anConteudo');
  const R = d.realocacao, P = d.plano;
  if (!R || !P) { el.innerHTML = '<div class="card" style="padding:18px 20px;color:var(--text-4);font-size:12.5px;">Sem plano ou carteira para realocar.</div>'; return; }
  const e = v => fmtEurVal(v), F = R.fases, pa = R.proximo_aporte, al = P.plano.alocacao, ap = P.plano.aportes, D = p2Diluir(d), V = P.verificacoes, S = R.satelite || [];
  const px = (v, m) => v.toLocaleString('pt-PT', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + (m === 'EUR' ? ' €' : ' $');
  let h = '';

  if (pa) {
    h += '<div class="p2-hero card"><div><div class="cx-lbl">Próximo aporte</div><div class="p2-big">' + e(pa.valor) + ' <span>→ ' + (pa.liquidez ? 'fica em liquidez na XTB' : esc(pa.destino.join(', '))) + '</span></div>' +
      '<div class="pl-txt">' + (pa.liquidez ? 'Nenhuma ficha cumpre hoje as regras de entrada. A liquidez na XTB passa a <b>' + e(R.caixa_xtb.disponivel + pa.valor) + '</b>, pronta para a primeira ficha que entrar na zona de compra.' : 'Cumprem as regras de entrada: <b>' + esc(pa.destino.join(', ')) + '</b>. A ordem segue o diário de decisões: razão numa frase e 72 horas de espera.') + '</div></div>' +
      (F ? '<div class="p2-fase">' + (F.fase === 1
        ? '<div class="h"><span><b>Fase 1</b> · 100% acções individuais' + (F.tech_acima ? ', só fora da tecnologia' : '') + '</span><span>faltam ' + e(F.necessario_fase1) + '</span></div>' +
          '<div class="q">~' + F.meses_fase1 + (F.meses_fase1 === 1 ? ' mês' : ' meses') + ' de ' + e(F.aporte_mes) + ' · núcleo de ' + p2pc(F.nucleo_pct) + ' para ' + F.nucleo_max + '%</div>' +
          '<div class="q" style="margin-top:6px;">Depois: fase 2, ' + F.divisao.nucleo + '% S&amp;P 500 (SXR8) e ' + F.divisao.individuais + '% acções individuais.</div>'
        : '<div class="h"><span><b>Fase 2</b> · ' + F.divisao.nucleo + '% S&amp;P 500 e ' + F.divisao.individuais + '% acções individuais</span></div><div class="q">Núcleo em ' + p2pc(F.nucleo_pct) + ' (máx. ' + F.nucleo_max + '%).' + (F.tech_acima ? ' Com a tecnologia acima do limite, só empresas fora da tecnologia.' : '') + '</div>') + '</div>' : '') + '</div>';
  }

  const grupos = [
    ['Podem receber · fora da tecnologia', S.filter(f => !f.bloqueio)],
    ['Bloqueadas pelo limite por empresa', S.filter(f => f.bloqueio && /transpar/.test(f.bloqueio))],
    ['Bloqueadas enquanto a tecnologia estiver acima de ' + al.tecnologia_max_pct + '%', S.filter(f => f.bloqueio && /tecnologia/.test(f.bloqueio))],
    ['Outros bloqueios', S.filter(f => f.bloqueio && !/transpar|tecnologia/.test(f.bloqueio))],
  ];
  const linha = f => {
    const dist = f.cumpre ? 0 : f.queda_pct, w = Math.max(3, 100 - Math.min(100, dist * 2));
    return '<tr style="cursor:pointer;" onclick="rdAbrir(\'' + esc(f.ticker) + '\')"><td><b>' + esc(f.ticker) + '</b> ' + esc(f.nome) + (f.tens ? '<span class="cx-chip">tens</span>' : '') + '<div class="q">' + esc(f.regra) + (f.bloqueio ? ' · ' + esc(f.bloqueio) : '') + '</div></td>' +
      '<td class="r">' + px(f.preco, f.moeda) + '</td><td class="r">' + px(f.preco_entrada, f.moeda) + '<div class="q">valor justo ' + px(f.valor_justo, f.moeda) + '</div></td>' +
      '<td style="min-width:150px;"><div class="p2-dist"><i style="width:' + w + '%;background:' + (f.cumpre ? 'var(--success)' : 'var(--accent)') + ';"></i></div><div class="q">' + (f.cumpre ? 'preço na zona' : 'precisa de cair ' + p2pc(dist)) + '</div></td>' +
      '<td class="r">' + (f.cumpre && !f.bloqueio ? '<span class="rd-pill rd-pos">Elegível</span>' : f.bloqueio ? '<span class="rd-pill rd-avi">Bloqueada</span>' : '<span class="rd-pill rd-neu">À espera</span>') + '</td></tr>';
  };
  const livres = grupos[0][1], nEmp = p2num((V.find(v => /^Número/.test(v.regra)) || {valor: '0'}).valor);
  h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Fichas · quem pode receber o próximo aporte</div><span>ordenadas pela distância à zona de compra · clica para ver a ficha</span></div>' +
    '<div class="cx-wrap"><table class="cx-table" style="min-width:720px;"><thead><tr><th>Empresa</th><th class="r">Preço</th><th class="r">Entra a</th><th>Distância</th><th class="r">Estado</th></tr></thead><tbody>' +
    grupos.filter(g => g[1].length).map(g => '<tr class="grp"><td colspan="5">' + g[0] + ' <span class="q" style="font-weight:500;">· ' + g[1].length + '</span></td></tr>' + g[1].slice().sort((a, b) => (a.cumpre ? 0 : a.queda_pct) - (b.cumpre ? 0 : b.queda_pct)).map(linha).join('')).join('') +
    ((R.sem_ficha || []).length ? '<tr class="grp"><td colspan="5">Sem ficha com valor justo · não podem receber</td></tr>' + R.sem_ficha.map(x => '<tr><td><b>' + esc(x.ticker) + '</b> ' + esc(x.nome) + (x.tens ? '<span class="cx-chip">tens</span>' : '') + '</td><td colspan="3" class="q">' + (x.tens ? 'posição actual sem valor justo' : x.favor + ' investidores do Radar a favor') + '</td><td class="r"><span class="rd-pill rd-cin">Sem ficha</span></td></tr>').join('') : '') +
    '</tbody></table></div>' +
    (pa && pa.liquidez ? '<div class="cx-alert gold"><b>O que trava os aportes.</b> ' + (livres.length ? 'Só há ' + livres.length + (livres.length === 1 ? ' ficha' : ' fichas') + ' sem bloqueio (' + livres.map(f => esc(f.nome) + ' a ' + p2pc(f.queda_pct)).join(', ') + ' da zona de compra).' : 'Nenhuma ficha está livre de bloqueios.') +
      ' Faltam fichas de negócios estáveis de qualidade, fora da tecnologia: é o trabalho da aba Pesquisa. Há ' + Math.max(0, al.max_empresas - nEmp) + ' lugares livres em ' + al.max_empresas + ' empresas.</div>' : '') + '</div>';

  const viola = V.filter(v => /^Empresa/.test(v.regra) && v.estado === 'viola').map(v => ({nome: v.regra.replace('Empresa: ', ''), actual: p2num(v.valor), limite: p2num(v.limite), nota: v.nota}));
  const est = R.estado.concat(viola);
  if (est.length) {
    const lento = viola.filter(x => D.depois(x.actual) > x.limite)[0];
    h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">O que os aportes corrigem, sem vender</div><span>dinheiro novo fora da tecnologia e do núcleo · preços constantes</span></div>' +
      '<div class="cx-wrap"><table class="cx-table" style="min-width:640px;"><thead><tr><th>Limite</th><th class="r">Hoje</th><th class="r">Máx.</th>' + (D.N > 0 ? '<th class="r">Depois da fase 1</th>' : '') + '<th class="r">Dinheiro novo para cumprir</th><th class="r">Quando</th></tr></thead><tbody>' +
      est.map(x => {
        const dp = D.depois(x.actual), nec = D.precisa(x.actual, x.limite), q = p2MesesPara(nec, ap);
        return '<tr><td>' + esc(x.nome.replace('Tema: ', 'Tema ')) + '</td><td class="r cx-neg">' + p2pc(x.actual) + '</td><td class="r">' + x.limite + '%</td>' + (D.N > 0 ? '<td class="r ' + (dp <= x.limite ? 'cx-pos' : 'cx-neg') + '">' + p2pc(dp) + '</td>' : '') +
          '<td class="r">' + e(nec) + '</td><td class="r">' + q.meses + (q.meses === 1 ? ' mês' : ' meses') + ' · ' + q.ate + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      (lento ? '<div class="cx-alert dash">' + esc(lento.nome) + ' é o limite mais lento: mesmo depois da fase 1 fica acima de ' + lento.limite + '%' + (lento.nota ? ' (' + esc(lento.nota) + ')' : '') + '. Não recebe mais dinheiro até lá.</div>' : '') + '</div>';
  }

  const rv = R.revisao, va = V.find(v => /^Aportes/.test(v.regra)), mes = new Date().getMonth() + 1, emCurso = mes >= 11;
  const depositado = va ? p2num(va.valor) : 0, falta = Math.max(0, ap.anual_minimo - depositado);
  const ind = d.carteira.posicoes.filter(x => x.grupo === 'individual').sort((a, b) => b.peso - a.peso)[0];
  h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Revisão anual · Novembro-Dezembro' + (emCurso ? ' <span class="cx-chip ap">em curso</span>' : '') + '</div><span>o único momento do ano para vender ou mudar regras</span></div><div class="p2-rvg">' +
    p2Ck(falta > 0 ? 'viola' : 'ok', 'Aportes de ' + new Date().getFullYear(), falta > 0 ? 'Faltam ' + e(falta) + ' para o mínimo de ' + e(ap.anual_minimo) + '. Conta o que está importado da XTB; novos depósitos entram com a próxima importação.' : 'Mínimo do ano cumprido.') +
    p2Ck(rv.acima12.length ? 'viola' : 'ok', 'Aparar acima de 12% (posição directa)', rv.acima12.length ? 'Aparar para 10%: ' + rv.acima12.map(p => esc(p.nome) + ' ' + p2pc(p.peso)).join(', ') + '.' : 'Nenhuma posição directa acima de 12%' + (ind ? ' (a maior é ' + esc(ind.nome) + ', ' + p2pc(ind.peso) + ')' : '') + '. A exposição por transparência corrige-se com aportes.') +
    p2Ck(rv.perdas.length ? 'manual' : 'ok', 'Perdas para compensar mais-valias', rv.perdas.length ? rv.perdas.map(p => esc(p.nome) + ' ' + e(p.perda_eur)).join(', ') + '. Ganhos latentes de ' + e(rv.ganhos_latentes) + ' ficam por realizar (mais-valias a 28%).' : 'Sem posições em perda. Ganhos latentes de ' + e(rv.ganhos_latentes) + ' ficam por realizar.') +
    (rv.residuais.length ? p2Ck('manual', 'Posições residuais', rv.residuais.map(p => esc(p.nome) + ' (' + e(p.valor) + ')').join(', ') + ': manter ou fechar.') : '') +
    p2Ck('manual', 'Teses e valores justos', 'Confirmar as fichas com mais de 12 meses e os gatilhos de venda activos.') +
    p2Ck('ok', 'Regras do plano', 'Plano v' + P.plano.versao + ' aprovado em ' + p2data(P.plano.aprovado_em) + '. Próxima revisão em ' + p2data(P.plano.proxima_revisao) + '.') +
    '</div></div>';

  const O = d.baldes && d.baldes.oportunidades;
  if (O) {
    const prox = livres.slice().sort((a, b) => a.queda_pct - b.queda_pct)[0];
    h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Reserva para oportunidades</div><span>' + e(O.hoje) + ' · BPI sem o chão + liquidez XTB · crédito a ' + String(O.taxa_credito).replace('.', ',') + '%</span></div>' +
      '<div class="bd-tranches">' + Array.from({length: Math.round(100 / O.max_pct)}, (_, i) => '<span' + ((i + 1) * O.tranche <= O.usado + 0.01 ? ' class="usada"' : '') + '>' + e(O.tranche) + '</span>').join('') + '</div>' +
      '<div class="pl-txt">' + (R.reserva.elegiveis.length ? 'Elegíveis agora: <b>' + R.reserva.elegiveis.map(esc).join(', ') + '</b>. Até ' + e(O.tranche) + ' por oportunidade, registada no diário de decisões.' :
        'Nenhuma oportunidade cumpre as regras: a reserva fica parada (≈ ' + e(O.custo_mensal) + '/mês de juros).' + (prox ? ' A mais próxima sem bloqueio é <b>' + esc(prox.nome) + '</b>, a ' + p2pc(prox.queda_pct) + ' da zona de compra.' : '')) + '</div></div>';
  }

  const nCtx = (d.posicoes_contexto || []).length + (d.candidatas || []).length + (d.temas_carteira || []).length;
  if (nCtx) h += '<div class="card" style="padding:14px 18px;margin-bottom:14px;"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;"><div><div class="card-title">Contexto das análises</div><div class="cx-sub">As tuas acções à luz das cartas (' + (d.posicoes_contexto || []).length + '), empresas que os investidores favorecem (' + (d.candidatas || []).length + ') e temas de mercado (' + (d.temas_carteira || []).length + ')</div></div>' +
    '<button class="btn btn-secondary btn-sm" onclick="p2Contexto(this)">Mostrar</button></div><div id="p2Ctx" style="display:none;margin-top:14px;"></div></div>';
  h += '<div style="font-size:11px;color:var(--text-4);line-height:1.6;padding:0 4px 8px;"><b>' + esc(d.aviso) + '</b></div>';
  el.innerHTML = h;
}
function p2Contexto(btn) {
  const c = document.getElementById('p2Ctx'), abrir = c.style.display === 'none';
  if (abrir && !c.innerHTML) c.innerHTML = anContexto(anDados);
  c.style.display = abrir ? '' : 'none';
  btn.textContent = abrir ? 'Esconder' : 'Mostrar';
}

// Objectivo: situacao de partida e os tres baldes do plano (seguranca, oportunidades, crescimento).
function anSituacaoBaldes(d) {
  const e = v => fmtEurVal(v), pc = v => String(v).replace('.', ',') + '%';
  const s = d.situacao, B = d.baldes;
  const kpi = (l, v, sub, cor) => '<div class="an-kpi"><div class="l">' + l + '</div><div class="v"' + (cor ? ' style="color:' + cor + ';"' : '') + '>' + v + '</div>' + (sub ? '<div class="s">' + sub + '</div>' : '') + '</div>';
  let h = '<div class="card" style="padding:18px 20px;margin-bottom:14px;border-left:3px solid var(--accent);">' +
    '<div class="card-title" style="margin-bottom:12px;">Situação de partida <span style="font-size:11px;color:var(--text-4);font-weight:500;">· média de ' + s.base_meses.length + ' meses completos</span></div><div class="an-kpis">' +
    kpi('Rendimento médio', e(s.media_entradas), 'por mês') +
    kpi('Despesa média', e(s.media_saidas), 'por mês') +
    kpi('Poupança média', e(s.poupanca_mensal), s.taxa_poupanca != null ? s.taxa_poupanca.toFixed(1) + '% do rendimento' : '', s.poupanca_mensal >= 0 ? 'var(--success)' : 'var(--danger)') +
    kpi('Liquidez própria', e(s.liquidez), (s.meses_cobertos != null ? s.meses_cobertos + ' meses de despesa' : '') + ' · chão no BPI + contas à ordem') +
    '</div></div>';
  if (!B) return h;
  const S = B.seguranca, O = B.oportunidades, C = B.crescimento;

  const partes = [['seg', 'Segurança', S.liquidez], ['opo', 'Oportunidades', O ? O.hoje : 0], ['cre', 'Crescimento', C.hoje]].filter(x => x[2] > 0);
  const tot = partes.reduce((t, x) => t + x[2], 0);
  h += '<div class="card bd-dist"><div class="bd-dist-h"><span class="card-title">Capital por balde do plano</span><b>' + e(tot) + '</b></div>' +
    '<div class="bd-bar">' + partes.map(x => '<span class="' + x[0] + '" style="width:' + (x[2] / tot * 100).toFixed(1) + '%;"></span>').join('') + '</div>' +
    '<div class="bd-leg">' + partes.map(x => '<span><i class="' + x[0] + '"></i>' + x[1] + ' <b>' + e(x[2]) + '</b> · ' + Math.round(x[2] / tot * 100) + '%</span>').join('') + '</div></div>';

  const card = (cls, n, titulo, sub, corpo) => '<div class="card bd-card ' + cls + '"><div class="bd-k">' + n + '</div><div class="bd-t">' + titulo + '</div><div class="bd-s">' + sub + '</div>' + corpo + '</div>';
  const row = (l, v, cor) => '<div class="an-row"><span>' + l + '</span><b' + (cor ? ' style="color:' + cor + ';"' : '') + '>' + v + '</b></div>';
  const passo = (tom, txt) => '<div class="bd-next ' + tom + '"><div class="bd-nl">Próximo passo</div>' + txt + '</div>';
  const regra = txt => '<div class="bd-regra"><b>Regra do plano.</b> ' + esc(txt) + '</div>';

  // 1. Seguranca
  let ps;
  if (S.falta > 0 && S.poupanca_mensal <= 0) ps = passo('avi', 'Faltam <b>' + e(S.falta) + '</b> e a poupança média é negativa (' + e(S.poupanca_mensal) + '/mês): o fundo não se repõe sozinho e os aportes saem daqui. ' +
    (S.meses_aportes != null ? 'Ao ritmo actual, a liquidez paga <b>' + S.meses_aportes + ' meses</b> de aportes. ' : '') + 'Prioridade: repor a poupança positiva.');
  else if (S.falta > 0) ps = passo('avi', 'Faltam <b>' + e(S.falta) + '</b>: cerca de <b>' + Math.ceil(S.falta / S.poupanca_mensal) + ' meses</b> de poupança ao ritmo actual.');
  else ps = passo('pos', 'Fundo completo. ' + (S.liquidez > S.alvo ? 'Os ' + e(S.liquidez - S.alvo) + ' acima do alvo podem reforçar o crescimento.' : ''));
  const b1 = card('seg', '1 · Segurança', 'Fundo de emergência', 'Chão de emergência no BPI + contas à ordem',
    '<div class="bd-v">' + e(S.hoje) + '<span> de ' + e(S.alvo) + '</span></div>' +
    '<div class="bd-meter"><i style="width:' + S.pct + '%;"></i></div><div class="bd-q">' + pc(S.pct) + ' · ' + esc(S.origem_alvo) + '</div>' +
    '<div style="margin-top:12px;">' + row('Falta', e(S.falta), S.falta > 0 ? 'var(--warning)' : 'var(--success)') +
      row('Poupança média', e(S.poupanca_mensal) + '/mês', S.poupanca_mensal >= 0 ? 'var(--success)' : 'var(--danger)') +
      (S.saida_mensal > 0 ? row('Sai para aportes', e(S.saida_mensal) + '/mês', 'var(--warning)') : '') +
      '</div>' +
    ps + '<div class="bd-onde"><b>Onde.</b> ' + esc(S.onde) + '</div>' + regra(S.regra));

  // 2. Oportunidades
  let b2 = '';
  if (O) {
    const po = O.elegiveis.length
      ? passo('pos', 'Elegíveis agora: <b>' + O.elegiveis.map(esc).join(', ') + '</b>. Até ' + e(O.tranche) + ' por oportunidade, com o destino escrito antes da ordem.')
      : passo('neu', 'Nenhuma oportunidade cumpre as regras: a reserva fica parada.' + (O.proxima ? ' A mais próxima é <b>' + esc(O.proxima.nome) + '</b>, que precisa de cair ' + pc(O.proxima.queda_pct) + (O.proxima.bloqueio ? ' (e o limite de tecnologia bloqueia hoje)' : '') + '.' : ''));
    b2 = card('opo', '2 · Oportunidades', 'Reserva do crédito', 'BPI sem o chão de emergência + liquidez na XTB · crédito a ' + pc(O.taxa_credito),
      '<div class="bd-v">' + e(O.hoje) + '</div>' +
      '<div class="bd-tranches">' + Array.from({length: Math.round(100 / O.max_pct)}, (_, i) => '<span' + ((i + 1) * O.tranche <= O.usado + 0.01 ? ' class="usada"' : '') + '>' + e(O.tranche) + '</span>').join('') + '</div>' +
      '<div class="bd-q">' + Math.round(100 / O.max_pct) + ' tranches de máx. ' + O.max_pct + '% · ' + (O.usado > 0 ? e(O.usado) + ' já usados' : 'nenhuma usada') + '</div>' +
      '<div style="margin-top:12px;">' + row('Juros do montante parado', '≈ ' + e(O.custo_mensal) + '/mês', 'var(--warning)') + '</div>' +
      po +
      '<div class="bd-onde"><b>Bolsa.</b> ' + esc(O.bolsa) + '</div><div class="bd-onde"><b>Imobiliário.</b> ' + esc(O.imobiliario) + '</div>' +
      '<div class="bd-regra"><b>Para a revisão anual (fora do plano actual).</b> Enquanto espera, guardar a reserva numa conta remunerada ou depósito com mobilização imediata reduz o custo do crédito sem perder disponibilidade.</div>');
  }

  // 3. Crescimento
  const L = (C.limites || []).filter(x => x.nome !== 'Satélite');
  const pcr = C.destino
    ? passo('neu', 'Os próximos <b>' + C.destino.meses + (C.destino.meses === 1 ? ' mês' : ' meses') + '</b> de aportes (' + e(C.destino.necessario) + ') vão só para o núcleo: ' + C.destino.composicao.map(c => c.pct + '% ' + esc(c.nome)).join(' + ') + ', até cumprir os limites sem vender.')
    : passo('pos', e(C.aporte_mensal) + '/mês no núcleo. O satélite só recebe quando uma ficha cumpre as regras de entrada.');
  const sc = c => '<div class="bd-sc"><div class="bd-sc-h"><span>' + esc(c.nome) + ' <span class="q">· ' + pc(c.retorno) + '/ano</span></span><b>' + e(c.p50) + '</b></div>' +
    '<div class="bd-sc-f"><span>cobre <b>' + e(c.mensal_p50) + '/mês</b> · intervalo ' + e(c.mensal_p10) + ' a ' + e(c.mensal_p90) + '/mês</span><span>prob. de atingir o alvo <b style="color:' + (c.prob_alvo >= 50 ? 'var(--success)' : c.prob_alvo >= 20 ? 'var(--warning)' : 'var(--danger)') + ';">' + pc(c.prob_alvo) + '</b></span></div></div>';
  const lim = (nome, v, limite, min) => {
    const ok = min ? v >= limite : v <= limite, esc_ = Math.max(limite * 1.4, v, 1);
    return '<div class="bd-lim"><span>' + nome + '</span><div class="rl-bar"><i style="width:' + Math.min(100, v / esc_ * 100).toFixed(1) + '%;background:' + (ok ? 'var(--success)' : 'var(--danger)') + ';"></i><b style="left:' + (limite / esc_ * 100).toFixed(1) + '%;"></b></div>' +
      '<b style="color:' + (ok ? 'var(--success)' : 'var(--danger)') + ';">' + pc(v) + '</b><span class="q">' + (min ? 'mín. ' : 'máx. ') + limite + '%</span></div>';
  };
  const b3 = card('cre', '3 · Crescimento', 'Carteira até ' + C.ano_alvo, 'XTB · ' + e(C.aporte_mensal) + '/mês (mín. ' + e(C.aporte_anual_minimo) + '/ano) durante ' + C.anos + ' anos',
    '<div class="bd-v">' + e(C.hoje) + '</div>' +
    '<div class="bd-lims">' + lim('Núcleo', C.nucleo_pct, C.nucleo_min, true) + lim('Satélite', C.satelite_pct, C.satelite_max) +
      L.map(x => lim(esc(x.nome.replace('Tema: ', '')), x.actual, x.limite)).join('') + '</div>' +
    pcr +
    '<div class="an-h">Em ' + C.ano_alvo + ' (mediana) · alvo ' + e(C.alvo_capital) + ' para ' + e(C.alvo_mensal) + '/mês</div>' + C.cenarios.map(sc).join('') +
    '<div class="bd-onde"><b>Onde.</b> ' + esc(C.onde) + '</div>' +
    regra('Queda tolerada de ' + C.queda_tolerada + '% sem vender. Com a composição actual, a volatilidade estimada é de ' + pc(C.vol) + '/ano.'));

  h += '<div class="bd-grid">' + b1 + b2 + b3 + '</div>';
  const P = d.pressupostos;
  h += '<div style="font-size:11px;color:var(--text-4);line-height:1.6;padding:0 4px 8px;">Crescimento: ' + P.simulacoes + ' simulações Monte Carlo com os aportes do plano até ' + C.ano_alvo + '. Volatilidade pela composição actual (núcleo ' + pc(Math.round(P.vol_nucleo * 100)) + ', satélite ' + pc(Math.round(P.vol_satelite * 100)) + '). Intervalo entre os percentis 10 e 90; "cobre" = retirada de 4%/ano a preços de hoje (inflação ' + pc(+(P.inflacao * 100).toFixed(1)) + '). ' +
    esc(P.nota) + '<br><b>' + esc(d.aviso) + '</b></div>';
  return h;
}

// Estado dos dados: faixa no topo das paginas de investimento, so quando ha dados velhos ou suspeitos.
function dadosAviso() {
  const corpo = document.querySelector('.page-body');
  if (!corpo || document.getElementById('dadosAviso')) return;
  fetch('/api/dados/estado').then(r => r.ok ? r.json() : null).then(d => {
    if (!d || !(d.resumo.erro + d.resumo.aviso)) return;
    const maus = d.itens.filter(i => i.estado !== 'ok');
    corpo.insertAdjacentHTML('afterbegin', '<div id="dadosAviso" class="dados-aviso ' + (d.resumo.erro ? 'erro' : 'aviso') + '" role="status"><b>' +
      (d.resumo.erro ? 'Dados com problemas' : 'Dados a precisar de atenção') + ':</b> ' + maus.slice(0, 3).map(i => esc(i.nome) + ' (' + esc(i.detalhe.split(' · ')[0]) + ')').join('; ') +
      (maus.length > 3 ? ' e mais ' + (maus.length - 3) : '') + '. <a href="/pressupostos#estado">Ver o estado dos dados</a></div>');
  }).catch(() => {});
}
document.addEventListener('DOMContentLoaded', dadosAviso);
