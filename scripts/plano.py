"""Carrega docs/plano_investimento.json na tabela objetivos (chave 'plano_investimento') e
alinha o objectivo FIRE com o plano (despesa alvo, aportes e retorno). Correr de novo actualiza.

Uso: .venv/bin/python scripts/plano.py
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

plano = json.load(open(os.path.join(rx.RAIZ, "docs", "plano_investimento.json"), encoding="utf-8"))
con, cur = rx.ligar(readonly=False)


def gravar(chave, payload):
    cur.execute("SELECT id FROM objetivos WHERE chave = %s", (chave,))
    if cur.fetchone():
        cur.execute("UPDATE objetivos SET payload_json = %s, atualizado_em = now() WHERE chave = %s", (json.dumps(payload, ensure_ascii=False), chave))
    else:
        cur.execute("INSERT INTO objetivos (chave, payload_json) VALUES (%s, %s)", (chave, json.dumps(payload, ensure_ascii=False)))


gravar("plano_investimento", plano)
cur.execute("SELECT payload_json FROM objetivos WHERE chave = 'fire'")
row = cur.fetchone()
fire = json.loads(row["payload_json"]) if row else {}
o = plano["objectivo"]
fire.update(idade=o["idade_actual"], ano_actual=o["ano_actual"], gastos_anuais=o["despesa_mensal_alvo"] * 12,
            contribuicao_anual=plano["aportes"]["anual_minimo"], aumento_anual=0, swr=o["taxa_retirada"],
            retorno=o["retorno_alvo"], inflacao=o["inflacao"])
gravar("fire", fire)
con.commit()
print("GRAVADO: plano v%s e objectivo FIRE" % plano["versao"])
