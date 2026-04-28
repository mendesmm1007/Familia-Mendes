"""Conversões seguras entre cêntimos (Integer) e EUR (Float).

Toda a aritmética monetária do sistema deve passar por estes helpers.
Os modelos guardam Integer cêntimos; a UI e parsers trabalham em EUR.
"""
from decimal import Decimal, ROUND_HALF_UP


def eur_to_centimos(val) -> int:
    """Converte EUR (float, str, Decimal) em cêntimos (int).

    Usa Decimal + ROUND_HALF_UP para evitar erros de precisão de float
    em valores como 0.1 + 0.2 != 0.3.
    """
    if val is None or val == '':
        return 0
    if isinstance(val, int) and not isinstance(val, bool):
        return val * 100
    d = Decimal(str(val)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
    return int(d * 100)


def centimos_to_eur(centimos) -> float:
    """Converte cêntimos (int) em EUR (float arredondado a 2 casas)."""
    if centimos is None:
        return 0.0
    return round(int(centimos) / 100, 2)


def fmt_eur(centimos) -> str:
    """Formata cêntimos como string EUR PT (ex: '1.234,56 €')."""
    eur = centimos_to_eur(centimos)
    sinal = '-' if eur < 0 else ''
    inteiro, dec = divmod(abs(int(eur * 100)), 100)
    grupos = []
    s = str(inteiro)
    while len(s) > 3:
        grupos.insert(0, s[-3:])
        s = s[:-3]
    grupos.insert(0, s)
    return f"{sinal}{'.'.join(grupos)},{dec:02d} €"
