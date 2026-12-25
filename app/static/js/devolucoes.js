// Contas divididas (Movimentos): ligar devolucoes a despesas, pelos dois lados, e ver o que falta receber.
// Depende das funcoes globais de dashboard.html/base.html (esc, fmtEur, cleanDesc, showToast, carregarVista).
(function () {
  let actual = null, aviso = null;
  const el = (id) => document.getElementById(id);
  const api = (url, opts) => fetch(url, opts).then((r) => r.json().then((d) => { if (!r.ok) throw new Error(d.erro || 'Erro'); return d; }));
  const env = (metodo, corpo) => ({ method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const dia = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
  const num = (v) => parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));

  // Texto por baixo do valor na lista de movimentos.
  window.devNota = function (t) {
    if (t.valor_liquido == null) return '';
    const ligado = Math.abs(t.valor - t.valor_liquido), falta = t.valor < 0 && t.a_receber ? t.a_receber - ligado : 0;
    const linhas = [];
    if (ligado && t.valor < 0) linhas.push('a tua parte ' + fmtEur(Math.abs(t.valor_liquido)));
    if (ligado && t.valor > 0) linhas.push(t.valor_liquido ? 'devolução, sobra ' + fmtEur(t.valor_liquido) : 'devolução ligada');
    if (falta > 0) linhas.push('falta receber ' + fmtEur(falta));
    return linhas.map((l) => '<div style="font-size:10.5px;font-weight:500;color:var(--text-3);white-space:nowrap;">' + l + '</div>').join('');
  };
  window.devBotao = function (t) {
    if (['Transferências Internas', 'Créditos', 'Operações de Capital', 'Empréstimos'].includes(t.categoria_nome)) return '<span class="btn btn-icon btn-sm" style="visibility:hidden;" aria-hidden="true"><i data-lucide="split" style="width:11px;height:11px;"></i></span>';
    const rot = t.valor > 0 ? 'É devolução de...' : 'Dividir';
    return '<button class="btn btn-ghost btn-icon btn-sm" onclick="abrirDevolucao(' + t.id + ')" title="' + rot + '" aria-label="' + rot + '"><i data-lucide="' + (t.valor > 0 ? 'undo-2' : 'split') + '" style="width:11px;height:11px;"></i></button>';
  };

  function linha(x, botao) {
    return '<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--border);">' +
      '<div style="flex:1;min-width:0;"><div style="font-size:12.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(cleanDesc(x.descricao)) + '</div>' +
      '<div style="font-size:11px;color:var(--text-3);">' + dia(x.data) + ' · ' + esc(CONTAS_LABEL[x.conta] || x.conta) + ' · ' + fmtEur(x.valor) + '</div></div>' + botao + '</div>';
  }

  function desenhar(q) {
    const t = actual, dev = t.tipo === 'devolucao', ligado = t.ligadas.reduce((s, x) => s + x.ligado, 0);
    const total = Math.abs(t.valor), parte = total - ligado;
    let h = '<div style="font-size:14px;font-weight:700;">' + esc(cleanDesc(t.descricao)) + '</div>' +
      '<div style="font-size:12px;color:var(--text-3);margin:2px 0 12px;">' + dia(t.data) + ' · ' + esc(CONTAS_LABEL[t.conta] || t.conta) + ' · no banco ' + fmtEur(t.valor) +
      (ligado ? ' · <b style="color:var(--text-1);">' + (dev ? 'por ligar ' : 'a tua parte ') + fmtEur(parte) + '</b>' : '') + '</div>';
    if (aviso) h += '<div style="font-size:12.5px;padding:10px 12px;border-radius:8px;background:rgba(201,168,76,0.10);margin-bottom:12px;">' + esc(aviso) + '</div>';
    if (!dev) {
      h += '<div class="form-group" style="margin-bottom:12px;"><label class="form-label" for="devParte">A tua parte (€)</label><div style="display:flex;gap:8px;">' +
        '<input id="devParte" class="form-control" inputmode="decimal" style="flex:1;" value="' + (t.a_receber != null ? ((total - t.a_receber) / 100).toFixed(2).replace('.', ',') : '') + '" placeholder="Ex: ' + (total / 200).toFixed(2).replace('.', ',') + '">' +
        '<button class="btn btn-secondary btn-sm" onclick="devMetade()">Metade</button><button class="btn btn-primary btn-sm" onclick="devGuardarParte()">Guardar</button></div>' +
        '<div style="font-size:11.5px;color:var(--text-3);margin-top:4px;">Serve para saberes quem falta pagar. A despesa só desce quando ligares o dinheiro recebido. Vazio: deixa de esperar.</div></div>';
    }
    if (t.ligadas.length) h += '<div class="form-label">' + (dev ? 'É devolução de' : 'Já devolvido') + '</div>' + t.ligadas.map((x) =>
      linha(x, '<span style="font-size:12px;font-weight:700;">' + fmtEur(x.ligado) + '</span><button class="btn btn-ghost btn-sm" onclick="devDesligar(' + x.ligacao_id + ')">Desligar</button>')).join('');
    if (!t.divisivel) h += '<div style="font-size:12.5px;color:var(--text-3);">Transferências entre as tuas contas e pagamentos de cartão não se dividem.</div>';
    else if (t.livre > 0) {
      h += '<div class="form-label" style="margin-top:14px;">' + (dev ? 'De que despesa é esta devolução?' : 'Ligar dinheiro recebido') + '</div>' +
        '<input id="devProcura" class="form-control" placeholder="Procurar por nome" style="margin-bottom:6px;" value="' + esc(q || '').replace(/"/g, '&quot;') + '">' +
        (t.sugestoes.length ? t.sugestoes.map((x) => linha(x, '<input class="form-control" inputmode="decimal" aria-label="Valor a ligar" id="devV' + x.id + '" style="width:84px;padding:5px 8px;font-size:12px;text-align:right;" value="' + (Math.min(x.livre, t.livre) / 100).toFixed(2).replace('.', ',') + '"><button class="btn btn-secondary btn-sm" onclick="devLigar(' + x.id + ')">Ligar</button>')).join('')
          : '<div style="font-size:12.5px;color:var(--text-3);padding:8px 0;">Nada encontrado perto desta data. Procura pelo nome.</div>');
    }
    el('devCorpo').innerHTML = h;
    const p = el('devProcura');
    if (p) p.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); carregar(p.value); } });
    if (window.lucide) lucide.createIcons();
  }
  function carregar(q) {
    return api('/api/transacoes/' + actual.id + '/ligacoes' + (q ? '?q=' + encodeURIComponent(q) : '')).then((d) => {
      actual = d;
      el('devTitulo').textContent = d.tipo === 'devolucao' ? 'É devolução de...' : 'Dividir despesa';
      desenhar(q);
    }).catch((e) => showToast(e.message, 'error'));
  }
  function mudou() { carregarVista(); loadResumo(); carregarPorReceber(); if (window.refreshCoaching) refreshCoaching(); return carregar(); }

  window.abrirDevolucao = function (id, msg) {
    actual = { id }; aviso = msg || null;
    el('devCorpo').innerHTML = '<div style="font-size:12.5px;color:var(--text-3);">A carregar...</div>';
    el('devModal').classList.add('show');
    carregar();
  };
  window.fecharDevolucao = () => el('devModal').classList.remove('show');
  window.devLigar = (id) => {
    const v = num(el('devV' + id).value);
    if (!(v > 0)) { showToast('Indica o valor a ligar', 'error'); return; }
    api('/api/transacoes/' + actual.id + '/ligacoes', env('POST', { com: id, valor: v })).then(() => { aviso = null; showToast('Ligada'); return mudou(); }).catch((e) => showToast(e.message, 'error'));
  };
  window.devDesligar = (lig) => api('/api/transacoes/' + actual.id + '/ligacoes/' + lig, { method: 'DELETE' }).then(() => { showToast('Desligada'); return mudou(); }).catch((e) => showToast(e.message, 'error'));
  window.devMetade = () => { el('devParte').value = (Math.round(Math.abs(actual.valor) / 2) / 100).toFixed(2).replace('.', ','); };
  window.devGuardarParte = () => {
    const txt = el('devParte').value.trim(), v = txt === '' ? null : num(txt);
    if (v !== null && !Number.isFinite(v)) { showToast('Valor inválido', 'error'); return; }
    api('/api/transacoes/' + actual.id + '/dividir', env('PUT', { minha_parte: v })).then(() => { showToast('Guardado'); return mudou(); }).catch((e) => showToast(e.message, 'error'));
  };

  window.carregarPorReceber = function () {
    const card = el('porReceberCard');
    if (!card) return;
    api('/api/devolucoes/por-receber').then((d) => {
      card.style.display = d.despesas.length ? '' : 'none';
      el('porReceberTotal').textContent = d.despesas.length ? fmtEur(d.total) : '';
      el('porReceberLista').innerHTML = d.despesas.map((x) => linha({ ...x, conta: 'recebido ' + fmtEur(x.recebido) },
        '<span style="font-size:12.5px;font-weight:700;">' + fmtEur(x.falta) + '</span><button class="btn btn-secondary btn-sm" onclick="abrirDevolucao(' + x.id + ')">Abrir</button>')).join('');
    }).catch(() => { card.style.display = 'none'; });
  };
})();
