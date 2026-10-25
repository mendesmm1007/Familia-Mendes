"""Bens e dividas passam a ter data de inicio (opcional; vazio = sempre existiu), para o grafico
de evolucao do patrimonio so os contar a partir dessa data. Idempotente.

Uso: .venv/bin/python scripts/migrar_bens_data_inicio.py
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

con, cur = rx.ligar(readonly=False)
cur.execute("ALTER TABLE bens ADD COLUMN IF NOT EXISTS data_inicio date")
# Refinanciamento: utilizacao de capital de 70.000 EUR no BPI a 13/10/2026
cur.execute("UPDATE bens SET data_inicio = '2026-10-13' WHERE nome = 'Refinanciamento' AND grupo = 'passivo' AND data_inicio IS NULL")
print("refinanciamento datado:", cur.rowcount)
con.commit()
cur.execute("SELECT id, nome, grupo, valor_centimos, data_inicio FROM bens ORDER BY id")
for r in cur.fetchall():
    print(dict(r))
