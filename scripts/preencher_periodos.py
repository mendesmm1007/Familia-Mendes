"""Preenche importacoes.periodo_inicio/periodo_fim das importacoes antigas.

Fonte: o periodo impresso no extracto (ficheiro no computador); sem ficheiro, o intervalo
das transaccoes da importacao. O periodo e usado para detectar extractos repetidos e
extractos em falta.
Uso: .venv/bin/python scripts/preencher_periodos.py [--aplicar]
"""
import os, sys, unicodedata
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

con, cur = rx.ligar(readonly=False)
nfc = lambda s: unicodedata.normalize("NFC", s or "")
extractos = rx.todos_os_extractos()
por_nome = {}
for e in extractos:
    for f in [e["ficheiro"], *e["copias"]]:
        b = nfc(os.path.basename(f))
        por_nome[(e["conta"], b)] = e["periodo"]
        por_nome[(e["conta"], b.replace(".xls", ".csv"))] = e["periodo"]
cur.execute("""select i.id, i.banco, i.nome_ficheiro, min(t.data) lo, max(t.data) hi from importacoes i
               left join transacoes t on t.importacao_id = i.id
               where i.periodo_inicio is null and coalesce(i.tipo,'') <> 'xtb' group by i.id order by i.id""")
for r in cur.fetchall():
    per = por_nome.get((r["banco"], nfc(r["nome_ficheiro"])))
    origem = "extracto"
    if not per and r["lo"]:
        per, origem = (r["lo"], r["hi"]), "transaccoes"
    if not per:
        continue
    cur.execute("update importacoes set periodo_inicio = %s, periodo_fim = %s where id = %s", (per[0], per[1], r["id"]))
    print(f"   {r['id']:3} {r['banco']:18} {per[0]} a {per[1]} ({origem})  {r['nome_ficheiro'][:45]}")
if "--aplicar" in sys.argv:
    con.commit(); print("GRAVADO.")
else:
    con.rollback(); print("ENSAIO: nada gravado. Para gravar: --aplicar")
