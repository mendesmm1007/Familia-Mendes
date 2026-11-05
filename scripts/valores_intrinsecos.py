"""Carrega docs/valores_intrinsecos_jf.json e docs/valores_intrinsecos_workolic.json na tabela objetivos
(chave 'valores_intrinsecos'), lidos pelo Radar e pela Pesquisa. Correr de novo actualiza.

Uso: .venv/bin/python scripts/valores_intrinsecos.py
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

def ler(nome):
    return json.load(open(os.path.join(rx.RAIZ, "docs", nome), encoding="utf-8"))

payload = {"jf": ler("valores_intrinsecos_jf.json"), "workolic": ler("valores_intrinsecos_workolic.json")}
con, cur = rx.ligar(readonly=False)
cur.execute("SELECT id FROM objetivos WHERE chave = 'valores_intrinsecos'")
if cur.fetchone():
    cur.execute("UPDATE objetivos SET payload_json = %s, atualizado_em = now() WHERE chave = 'valores_intrinsecos'", (json.dumps(payload, ensure_ascii=False),))
else:
    cur.execute("INSERT INTO objetivos (chave, payload_json) VALUES ('valores_intrinsecos', %s)", (json.dumps(payload, ensure_ascii=False),))
con.commit()
print("GRAVADO: JF %d empresas (%s), Workolic %d empresas (%s)" % (len(payload["jf"]["empresas"]), payload["jf"]["data"], len(payload["workolic"]["empresas"]), payload["workolic"]["data"]))
