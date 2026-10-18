"""Carrega as fichas de docs/watchlist/*.json na tabela acoes_observacao (aba Investimentos >
Acções em observação). Uma ficha por accao; correr de novo actualiza-a.

Uso: .venv/bin/python scripts/watchlist.py [TICKER ...]
"""
import glob, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

pasta = os.path.join(rx.RAIZ, "docs", "watchlist")
filtro = {t.upper() for t in sys.argv[1:]}
con, cur = rx.ligar(readonly=False)
cur.execute("""CREATE TABLE IF NOT EXISTS acoes_observacao (
  ticker text PRIMARY KEY, ficha jsonb NOT NULL,
  criada_em timestamptz NOT NULL DEFAULT now(), atualizada_em timestamptz NOT NULL DEFAULT now())""")
cur.execute("ALTER TABLE acoes_observacao ENABLE ROW LEVEL SECURITY")
for f in sorted(glob.glob(os.path.join(pasta, "*.json"))):
    ficha = json.load(open(f, encoding="utf-8"))
    t = ficha["ticker"].upper()
    if filtro and t not in filtro:
        continue
    cur.execute("""INSERT INTO acoes_observacao (ticker, ficha) VALUES (%s, %s::jsonb)
                   ON CONFLICT (ticker) DO UPDATE SET ficha = EXCLUDED.ficha, atualizada_em = now()""",
                (t, json.dumps(ficha, ensure_ascii=False)))
    print(f"   {t:8} {ficha['nome']}")
con.commit()
print("GRAVADO.")
