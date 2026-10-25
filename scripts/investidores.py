"""Carrega docs/investidores/ na BD (aba Investimentos > Radar de investidores):
empresas.json -> radar_empresas; <investidor>/<periodo>.json -> cartas_investidores.
Uma ficha por carta; correr de novo actualiza-a.

Uso: .venv/bin/python scripts/investidores.py
"""
import glob, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

pasta = os.path.join(rx.RAIZ, "docs", "investidores")
con, cur = rx.ligar(readonly=False)
cur.execute("""CREATE TABLE IF NOT EXISTS radar_empresas (
  ticker text PRIMARY KEY, ficha jsonb NOT NULL, atualizada_em timestamptz NOT NULL DEFAULT now())""")
cur.execute("""CREATE TABLE IF NOT EXISTS cartas_investidores (
  id text PRIMARY KEY, investidor text NOT NULL, periodo text NOT NULL, ficha jsonb NOT NULL,
  atualizada_em timestamptz NOT NULL DEFAULT now())""")
for t in ("radar_empresas", "cartas_investidores"):
    cur.execute(f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY")

for e in json.load(open(os.path.join(pasta, "empresas.json"), encoding="utf-8"))["empresas"]:
    cur.execute("""INSERT INTO radar_empresas (ticker, ficha) VALUES (%s, %s::jsonb)
                   ON CONFLICT (ticker) DO UPDATE SET ficha = EXCLUDED.ficha, atualizada_em = now()""",
                (e["ticker"].upper(), json.dumps(e, ensure_ascii=False)))
print("   empresas carregadas")

for f in sorted(glob.glob(os.path.join(pasta, "*", "*.json"))):
    c = json.load(open(f, encoding="utf-8"))
    cid = f"{c['investidor']}/{c['periodo']}"
    cur.execute("""INSERT INTO cartas_investidores (id, investidor, periodo, ficha) VALUES (%s, %s, %s, %s::jsonb)
                   ON CONFLICT (id) DO UPDATE SET ficha = EXCLUDED.ficha, investidor = EXCLUDED.investidor,
                   periodo = EXCLUDED.periodo, atualizada_em = now()""",
                (cid, c["investidor"], c["periodo"], json.dumps(c, ensure_ascii=False)))
    print(f"   {cid}")
con.commit()
print("GRAVADO.")
