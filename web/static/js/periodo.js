// Mês financeiro: ciclo do ordenado (dia 21, ou último dia útil anterior) em vez de mês civil.
// Espelha app/services/periodo.py e supabase/functions/_shared/periodo.ts — manter em sincronia.
// Exposto como window.Periodo para uso inline nos templates (sem build de bundler).
(function (global) {
  var FERIADOS_FIXOS_MD = [
    [1, 1], [4, 25], [5, 1], [6, 10], [8, 15], [10, 5], [11, 1], [12, 1], [12, 8], [12, 25],
  ];
  var NOMES_MESES_PT = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
  ];

  function addDias(d, n) {
    var r = new Date(d);
    r.setDate(r.getDate() + n);
    return r;
  }

  function mesmaData(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  // Domingo de Páscoa via algoritmo de Gauss/Meeus (Anonymous Gregorian algorithm).
  function pascoa(ano) {
    var a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
    var d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    var h = (19 * a + b - d - g + 15) % 30;
    var i = Math.floor(c / 4), k = c % 4;
    var l = (32 + 2 * e + 2 * i - h - k) % 7;
    var m = Math.floor((a + 11 * h + 22 * l) / 451);
    var mes = Math.floor((h + l - 7 * m + 114) / 31);
    var dia = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(ano, mes - 1, dia);
  }

  function feriadosPt(ano) {
    var fixos = FERIADOS_FIXOS_MD.map(function (md) { return new Date(ano, md[0] - 1, md[1]); });
    var p = pascoa(ano);
    return fixos.concat([addDias(p, -2), addDias(p, 60)]); // Sexta-feira Santa, Corpo de Deus
  }

  function ehDiaUtil(d) {
    var dow = d.getDay();
    if (dow === 0 || dow === 6) return false;
    return !feriadosPt(d.getFullYear()).some(function (f) { return mesmaData(f, d); });
  }

  function ultimoDiaUtilAte(d) {
    var r = new Date(d);
    while (!ehDiaUtil(r)) r = addDias(r, -1);
    return r;
  }

  function diaPagamento(ano, mes) {
    return ultimoDiaUtilAte(new Date(ano, mes - 1, 21));
  }

  // Bounds [inicio, fim] (ambos Date, fim é o dia do próximo pagamento — usar < fim ao filtrar).
  function mesFinanceiroBounds(anoMes) {
    var partes = anoMes.split('-').map(Number);
    var ano = partes[0], mes = partes[1];
    var anoAnt = mes === 1 ? ano - 1 : ano;
    var mesAnt = mes === 1 ? 12 : mes - 1;
    return [diaPagamento(anoAnt, mesAnt), diaPagamento(ano, mes)];
  }

  // Dado um Date, devolve o 'YYYY-MM' do ciclo (mês financeiro) a que pertence.
  function mesFinanceiroRotulo(d) {
    var pagamento = diaPagamento(d.getFullYear(), d.getMonth() + 1);
    if (d < pagamento) {
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    }
    var mesSeg = d.getMonth() === 11 ? 1 : d.getMonth() + 2;
    var anoSeg = d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear();
    return anoSeg + '-' + String(mesSeg).padStart(2, '0');
  }

  function mesFinanceiroAnterior(anoMes) {
    var partes = anoMes.split('-').map(Number);
    var ano = partes[0], mes = partes[1];
    if (mes === 1) return (ano - 1) + '-12';
    return ano + '-' + String(mes - 1).padStart(2, '0');
  }

  function mesFinanceiroSeguinte(anoMes) {
    var partes = anoMes.split('-').map(Number);
    var ano = partes[0], mes = partes[1];
    if (mes === 12) return (ano + 1) + '-01';
    return ano + '-' + String(mes + 1).padStart(2, '0');
  }

  function deslocarMesFinanceiro(anoMes, delta) {
    var c = anoMes, k;
    if (delta > 0) { for (k = 0; k < delta; k++) c = mesFinanceiroSeguinte(c); }
    else if (delta < 0) { for (k = 0; k < -delta; k++) c = mesFinanceiroAnterior(c); }
    return c;
  }

  function fmtDiaMes(d) {
    return String(d.getDate()).padStart(2, '0') + ' ' + NOMES_MESES_PT[d.getMonth()].slice(0, 3);
  }

  // Ex: labelMesFinanceiroPt('2026-04') -> 'Abril 2026 (21 Mar - 20 Abr)'
  function labelMesFinanceiroPt(anoMes, opts) {
    opts = opts || {};
    var partes = anoMes.split('-').map(Number);
    var ano = partes[0], mes = partes[1];
    var bounds = mesFinanceiroBounds(anoMes);
    var fimIncl = addDias(bounds[1], -1);
    var nomeMes = opts.curto ? NOMES_MESES_PT[mes - 1].slice(0, 3) : NOMES_MESES_PT[mes - 1];
    return nomeMes + ' ' + ano + ' (' + fmtDiaMes(bounds[0]) + ' - ' + fmtDiaMes(fimIncl) + ')';
  }

  // Preenche um <select> com opções de mês financeiro.
  // opts.desde / opts.ate: intervalo de deslocamento face ao mês actual (0 = actual,
  //   positivo = meses passados, negativo = meses futuros) — desde inclusive, ate exclusive.
  //   Ex: {desde:-2, ate:12} gera 2 meses futuros + actual + 11 meses passados.
  // opts.curto: nomes de mês abreviados ('Mar' em vez de 'Março').
  // opts.marcarActual: marca o mês actual (delta 0) como selected (default true).
  function gerarOpcoesMesFinanceiro(select, opts) {
    opts = opts || {};
    var desde = opts.desde != null ? opts.desde : 0;
    var ate = opts.ate != null ? opts.ate : 12;
    var marcarActual = opts.marcarActual !== false;
    var mesActual = mesFinanceiroRotulo(new Date());
    for (var i = desde; i < ate; i++) {
      var anoMes = deslocarMesFinanceiro(mesActual, -i);
      var opt = document.createElement('option');
      opt.value = anoMes;
      opt.textContent = labelMesFinanceiroPt(anoMes, { curto: opts.curto });
      if (marcarActual && i === 0) opt.selected = true;
      select.appendChild(opt);
    }
  }

  global.Periodo = {
    feriadosPt: feriadosPt,
    diaPagamento: diaPagamento,
    mesFinanceiroBounds: mesFinanceiroBounds,
    mesFinanceiroRotulo: mesFinanceiroRotulo,
    mesFinanceiroAnterior: mesFinanceiroAnterior,
    mesFinanceiroSeguinte: mesFinanceiroSeguinte,
    labelMesFinanceiroPt: labelMesFinanceiroPt,
    gerarOpcoesMesFinanceiro: gerarOpcoesMesFinanceiro,
  };
})(window);
