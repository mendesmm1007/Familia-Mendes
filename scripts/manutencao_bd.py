"""Indices e manutencao da BD (idempotente). Uso: .venv/bin/python scripts/manutencao_bd.py"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

INDICES = [
    "create index if not exists ix_transacoes_importacao on transacoes (importacao_id)",
    "create index if not exists ix_transacoes_conta_data on transacoes (conta, data)",
    "create index if not exists ix_transacoes_inv_ativo_data on transacoes_investimento (ativo_id, data)",
    "create index if not exists ix_orcamentos_ano_mes on orcamentos_categoria (ano_mes)",
]
con, cur = rx.ligar(readonly=False)
for q in INDICES:
    cur.execute(q)
    print("ok:", q.split(" on ")[1])
cur.execute("analyze")
con.commit()
