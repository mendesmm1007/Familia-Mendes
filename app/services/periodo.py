"""Mês financeiro: ciclo do ordenado (dia 21, ou último dia útil anterior) em vez de mês civil.

Regra: mes_financeiro(M) = [dia_pagamento(M-1), dia_pagamento(M)) — um ciclo que
começa no pagamento ajustado de um mês civil e acaba no dia anterior ao pagamento
ajustado do mês civil seguinte é rotulado pelo mês onde cai a maioria dos dias
(o mês do pagamento que o fecha).
"""
from datetime import date, timedelta

FERIADOS_FIXOS_MD = [
    (1, 1),    # Ano Novo
    (4, 25),   # Dia da Liberdade
    (5, 1),    # Dia do Trabalhador
    (6, 10),   # Dia de Portugal
    (8, 15),   # Assunção de Nossa Senhora
    (10, 5),   # Implantação da República
    (11, 1),   # Todos os Santos
    (12, 1),   # Restauração da Independência
    (12, 8),   # Imaculada Conceição
    (12, 25),  # Natal
]


def _pascoa(ano: int) -> date:
    """Domingo de Páscoa via algoritmo de Gauss/Meeus (Anonymous Gregorian algorithm)."""
    a = ano % 19
    b = ano // 100
    c = ano % 100
    d = b // 4
    e = b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i = c // 4
    k = c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    mes = (h + l - 7 * m + 114) // 31
    dia = ((h + l - 7 * m + 114) % 31) + 1
    return date(ano, mes, dia)


def feriados_pt(ano: int) -> set:
    """Os 13 feriados nacionais portugueses (fixos + móveis) de um ano."""
    pascoa = _pascoa(ano)
    fixos = {date(ano, mes, dia) for mes, dia in FERIADOS_FIXOS_MD}
    moveis = {pascoa - timedelta(days=2), pascoa + timedelta(days=60)}  # Sexta-feira Santa, Corpo de Deus
    return fixos | moveis


def eh_dia_util(d: date) -> bool:
    return d.weekday() < 5 and d not in feriados_pt(d.year)


def ultimo_dia_util_ate(d: date) -> date:
    """Recua a partir de d até encontrar um dia útil (inclusive)."""
    while not eh_dia_util(d):
        d -= timedelta(days=1)
    return d


def dia_pagamento(ano: int, mes: int) -> date:
    """Dia em que o ordenado é pago no mês civil (ano, mes): dia 21, ou o último dia útil anterior."""
    return ultimo_dia_util_ate(date(ano, mes, 21))


def ano_mes_to_dates(ano_mes: str):
    """Bounds [inicio, fim) do mês financeiro 'YYYY-MM'.

    Drop-in replacement para as várias cópias locais de `_ano_mes_to_dates`
    que calculavam mês civil.
    """
    if not ano_mes:
        return None, None
    ano, mes = map(int, ano_mes.split('-'))
    ano_ant, mes_ant = (ano - 1, 12) if mes == 1 else (ano, mes - 1)
    return dia_pagamento(ano_ant, mes_ant), dia_pagamento(ano, mes)


def mes_financeiro_rotulo(d: date) -> str:
    """Dado um dia, devolve o 'YYYY-MM' do ciclo (mês financeiro) a que pertence."""
    pagamento = dia_pagamento(d.year, d.month)
    if d < pagamento:
        return f'{d.year}-{d.month:02d}'
    ano_seg, mes_seg = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
    return f'{ano_seg}-{mes_seg:02d}'


def mes_financeiro_anterior(ano_mes: str) -> str:
    ano, mes = map(int, ano_mes.split('-'))
    if mes == 1:
        return f'{ano - 1}-12'
    return f'{ano}-{mes - 1:02d}'


def mes_financeiro_seguinte(ano_mes: str) -> str:
    ano, mes = map(int, ano_mes.split('-'))
    if mes == 12:
        return f'{ano + 1}-01'
    return f'{ano}-{mes + 1:02d}'


_NOMES_MESES_PT = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]


def label_mes_financeiro_pt(ano_mes: str) -> str:
    """Ex: '2026-04' -> 'Abril (21 Mar - 20 Abr)'."""
    ano, mes = map(int, ano_mes.split('-'))
    inicio, fim = ano_mes_to_dates(ano_mes)
    fim_incl = fim - timedelta(days=1)
    nome_mes = _NOMES_MESES_PT[mes - 1]
    return f'{nome_mes} ({inicio.day:02d} {_NOMES_MESES_PT[inicio.month - 1][:3]} - {fim_incl.day:02d} {_NOMES_MESES_PT[fim_incl.month - 1][:3]})'
