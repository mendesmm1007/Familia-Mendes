"""Migracao do balanco do Patrimonio (Nov/2026). Idempotente.

- bens.detalhes (jsonb): valor comercial dos imoveis e condicoes dos creditos (amortizacao automatica)
- casa pelo valor de avaliacao bancaria (419.000 EUR), comercial 470.000 EUR
- credito habitacao 234.000 EUR e refinanciamento 70.000 EUR: 2,85% fixa ate Out/2029, depois
  Euribor 6M + 0,7% (projeccao a 2,85% ate haver Euribor real), 480 meses desde 13/10/2026
- notas nos movimentos do BPI que compoem o Livro da reserva

Uso: set -a; source .env; set +a; .venv/bin/python scripts/migrar_patrimonio_balanco.py [--aplicar]
Sem --aplicar mostra o que mudaria e nao grava nada.
"""
import json
import os
import sys

import psycopg2

APLICAR = '--aplicar' in sys.argv

CONDICOES = {
    'taxa_pct': 2.85, 'prazo_meses': 480, 'fim_taxa_fixa': '2029-10',
    'indexante': 'Euribor 6M', 'spread_pct': 0.7, 'taxa_variavel_pct': 2.85,
}
BENS = [
    # (filtro categoria, filtro nome ILIKE, valor EUR, data_inicio, detalhes, nome novo)
    ('imovel', '%Canidelo%', 419000, None, {'valor_comercial': 470000}, None),
    ('credito_habitacao', '%', 234000, '2026-10-13',
     {**CONDICOES, 'prestacao': 822, 'seguros': {'vida': 22, 'multirriscos': 32}, 'substitui_anterior': True}, 'Crédito habitação'),
    ('emprestimo', '%Refinanciamento%', 70000, '2026-10-13', {**CONDICOES, 'prestacao': 246, 'finalidade': 'reserva'}, None),
]
NOTAS_BPI = [
    ("descricao = 'UTILIZACAO DE CAPITAL - 006587492165002'", 'Entrada do refinanciamento'),
    ("descricao = 'SELO S/ UTILIZACAO CAPITAL - 006587492165002'", 'Imposto do selo sobre a utilização do capital'),
    ("data = '2026-10-13' AND valor = -767000", 'Pagamento do crédito ao avô'),
    ("descricao = 'TRANSFERENCIA A DEBITO 06587492'", 'Despesas do refinanciamento'),
    ("descricao = 'CREDITOS DIVERSOS 006587492165001'", 'Reembolso do BPI de metade das despesas do refinanciamento'),
]


def main():
    con = psycopg2.connect(os.environ['DATABASE_URL'])
    cur = con.cursor()
    cur.execute("ALTER TABLE bens ADD COLUMN IF NOT EXISTS detalhes jsonb")
    for cat, nome, valor, di, det, novo in BENS:
        cur.execute("SELECT id, nome FROM bens WHERE categoria = %s AND nome ILIKE %s ORDER BY id", (cat, nome))
        linhas = cur.fetchall()
        if len(linhas) != 1:
            print(f'  AVISO {cat} {nome}: {len(linhas)} registos, nao alterado')
            continue
        bid, actual = linhas[0]
        cur.execute(
            "UPDATE bens SET valor_centimos = %s, data_inicio = %s, detalhes = %s::jsonb, nome = %s, atualizado_em = NOW() WHERE id = %s",
            (valor * 100, di, json.dumps(det, ensure_ascii=False), novo or actual, bid))
        print(f'  bem {bid} {actual}: {valor} EUR, inicio {di}, {det}')
    # Notas ja escritas mantem-se; a do avo e generica e recebe o motivo a frente.
    for cond, nota in NOTAS_BPI:
        cur.execute(f"UPDATE transacoes SET notas = %s WHERE conta = 'bpi' AND {cond} AND (notas IS NULL OR notas = '')", (nota,))
        print(f'  nota "{nota}": {cur.rowcount} movimento(s)')
    cur.execute("""UPDATE transacoes SET notas = 'Pagamento do crédito ao avô · ' || notas
        WHERE conta = 'bpi' AND data = '2026-10-13' AND valor = -767000 AND notas IS NOT NULL AND notas <> '' AND notas NOT ILIKE '%%avô%%'""")
    print(f'  nota do avo acrescentada: {cur.rowcount} movimento(s)')
    if APLICAR:
        con.commit()
        print('Gravado.')
    else:
        con.rollback()
        print('Simulacao: nada gravado. Correr com --aplicar.')


if __name__ == '__main__':
    main()
