"""Reconstroi os saldos de referencia (snapshots_saldo) a partir de todos os extractos.

Cada extracto da um saldo de fecho certo (validado: saldo inicial + movimentos = saldo final).
Substitui os snapshots 'extracto'/'manual' das contas com extractos por um por extracto.
Os do cartao Bankinter (sem extractos com saldo) ficam como estao.

Uso: .venv/bin/python scripts/reconstruir_snapshots.py [--aplicar]
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

con, cur = rx.ligar(readonly=False)
extractos = [e for e in rx.relevantes(cur, rx.todos_os_extractos()) if e.get("fim") is not None and e["conta"] != "bankinter_cc"]
cur.execute("select id, nome_ficheiro, banco from importacoes")
imps = cur.fetchall()
contas = sorted({e["conta"] for e in extractos})
cur.execute("delete from snapshots_saldo where conta = any(%s) and origem in ('extracto', 'manual')", (contas,))
print(f"removidos {cur.rowcount} snapshots antigos de {', '.join(contas)}")
vistos = set()
for e in sorted(extractos, key=lambda e: (e["conta"], e["periodo"][1])):
    k = (e["conta"], e["periodo"][1])
    if k in vistos:  # exports sobrepostos com o mesmo fecho
        continue
    vistos.add(k)
    nomes = {os.path.basename(f) for f in [e["ficheiro"], *e["copias"]]}
    imp = next((i["id"] for i in imps if i["banco"] == e["conta"] and i["nome_ficheiro"] in nomes), None)
    cur.execute("insert into snapshots_saldo (conta, data, saldo_centimos, origem, importacao_id, criada_em) values (%s,%s,%s,'extracto',%s,now())",
                (e["conta"], e["periodo"][1], e["fim"], imp))
    print(f"   {e['conta']:18} {e['periodo'][1]} {rx.eur(e['fim']):>11}  {os.path.basename(e['ficheiro'])}")
if "--aplicar" in sys.argv:
    con.commit(); print("GRAVADO.")
else:
    con.rollback(); print("ENSAIO: nada gravado. Para gravar: --aplicar")
