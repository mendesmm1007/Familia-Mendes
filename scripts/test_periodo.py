"""Testes standalone do helper de mês financeiro (app/services/periodo.py).

Correr com: python scripts/test_periodo.py
"""
import sys
from pathlib import Path
from datetime import date, timedelta

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.services.periodo import (  # noqa: E402
    feriados_pt, eh_dia_util, ultimo_dia_util_ate, dia_pagamento,
    ano_mes_to_dates, mes_financeiro_rotulo, mes_financeiro_anterior,
    mes_financeiro_seguinte, label_mes_financeiro_pt,
)

falhas = []


def check(desc, actual, expected):
    if actual != expected:
        falhas.append(f'FALHOU: {desc}\n  esperado: {expected!r}\n  obtido:   {actual!r}')
    else:
        print(f'OK: {desc}')


# --- dia 21 em dia útil normal ---
# 2026-01-21 é quarta-feira, sem feriado
check('dia 21 em dia útil normal (2026-01)', dia_pagamento(2026, 1), date(2026, 1, 21))

# --- dia 21 a fim-de-semana ---
# 2026-02-21 é sábado -> recua para sexta 2026-02-20
check('dia 21 a fim-de-semana (2026-02, sábado)', dia_pagamento(2026, 2), date(2026, 2, 20))

# --- dia 21 em feriado fixo ---
# 25 Abril: procurar um ano em que caia dia 21... na verdade o feriado fixo tem de
# coincidir com o dia 21 em si. Usamos antes um caso onde o dia 21 cai em domingo
# e o dia útil anterior (sábado) também não é útil -> recua mais.
# 2027-11-21 é domingo -> sexta 2027-11-19
check('dia 21 a fim-de-semana (2027-11, domingo)', dia_pagamento(2027, 11), date(2027, 11, 19))

check('10 Junho está nos feriados fixos', date(2027, 6, 10) in feriados_pt(2027), True)

# --- feriado móvel ---
# Páscoa 2026 é 5 Abril (data pública conhecida)
pascoa_2026_esperada = date(2026, 4, 5)
sexta_santa_2026 = pascoa_2026_esperada - timedelta(days=2)
corpo_deus_2026 = pascoa_2026_esperada + timedelta(days=60)
check('Sexta-feira Santa 2026 está nos feriados', sexta_santa_2026 in feriados_pt(2026), True)
check('Corpo de Deus 2026 está nos feriados', corpo_deus_2026 in feriados_pt(2026), True)

# --- wraparound Dezembro/Janeiro ---
inicio_jan, fim_jan = ano_mes_to_dates('2026-01')
check('ano_mes_to_dates(2026-01) início = pagamento Dez 2025', inicio_jan, dia_pagamento(2025, 12))
check('ano_mes_to_dates(2026-01) fim = pagamento Jan 2026', fim_jan, dia_pagamento(2026, 1))

# --- roundtrip: mes_financeiro_rotulo nos extremos do bounds ---
for ano_mes in ('2026-01', '2026-03', '2026-04', '2026-12', '2027-06'):
    inicio, fim = ano_mes_to_dates(ano_mes)
    fim_incl = fim - timedelta(days=1)
    check(f'roundtrip rotulo(inicio) == {ano_mes}', mes_financeiro_rotulo(inicio), ano_mes)
    check(f'roundtrip rotulo(fim-1dia) == {ano_mes}', mes_financeiro_rotulo(fim_incl), ano_mes)

# --- exemplo do enunciado: 21 Mar a 20 Abr = "2026-04" ---
inicio_abr, fim_abr = ano_mes_to_dates('2026-04')
check('bounds 2026-04 início = pagamento Março', inicio_abr, dia_pagamento(2026, 3))
check('bounds 2026-04 fim = pagamento Abril', fim_abr, dia_pagamento(2026, 4))
check('dia 25 Março pertence a 2026-04', mes_financeiro_rotulo(date(2026, 3, 25)), '2026-04')
check('dia 15 Março pertence a 2026-03', mes_financeiro_rotulo(date(2026, 3, 15)), '2026-03')

# --- mes_financeiro_anterior / seguinte ---
check('mes_financeiro_anterior(2026-01)', mes_financeiro_anterior('2026-01'), '2025-12')
check('mes_financeiro_seguinte(2025-12)', mes_financeiro_seguinte('2025-12'), '2026-01')
check('mes_financeiro_anterior(2026-07)', mes_financeiro_anterior('2026-07'), '2026-06')
check('mes_financeiro_seguinte(2026-07)', mes_financeiro_seguinte('2026-07'), '2026-08')

# --- label ---
label = label_mes_financeiro_pt('2026-04')
print(f'label 2026-04 = {label!r}')
check('label 2026-04 contém "Abril"', 'Abril' in label, True)

print()
if falhas:
    print(f'{len(falhas)} falha(s):\n')
    for f in falhas:
        print(f)
        print()
    sys.exit(1)
else:
    print('Todos os testes passaram.')
