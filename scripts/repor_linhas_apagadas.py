"""Correccao unica (Dez/2026): repoe as linhas do banco apagadas ou alteradas a mao, liga as
devolucoes as despesas e corrige facturas, importacao do cartao Bankinter e a linha repetida do BPI.

Uso: python scripts/repor_linhas_apagadas.py [--gravar]   (sem --gravar simula e desfaz)
Precisa de scripts/migrar_devolucoes.py. Depois de gravar: scripts/processar_cartoes.ts.
"""
import datetime as dt, hashlib, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as R

GRAVAR = "--gravar" in sys.argv
VALORES_DO_BANCO = {1316: (-2000, -3972), 1601: (-2725, -5450), 3068: (-541, -3353), 3179: (-4500, -7994)}
# despesa (conta, data, valor) <- devolucoes; deduzidas da ordem em que foram apagadas
LIGACOES = [
    (("santander", "2026-05-05", -4110), [("santander", "2026-05-05", v) for v in (1027, 1028, 1030)]),
    (("santander", "2026-05-20", -5000), [("santander", "2026-05-20", 2500)] * 2),
    (("santander", "2026-05-21", -2500), [("santander", "2026-05-21", 2500)]),
    (("santander", "2026-05-27", -18260), [("santander", "2026-05-27", v) for v in (1785, 1785, 1785, 5355, 5355)]),
    (("santander", "2026-06-24", -39800), [("santander", "2026-06-24", 39800)]),
    (("santander", "2026-08-10", -3747), [("santander", "2026-08-10", 3800)]),
    (("santander", "2026-08-11", -296), [("santander", "2026-08-11", 296)]),
    (("santander", "2026-08-12", -3972), [("santander", "2026-08-12", 2000)]),
    (("santander", "2026-08-12", -360), [("santander", "2026-08-12", 360)]),
    (("santander", "2026-08-14", -510), [("santander", "2026-08-14", 510)]),
    (("santander", "2026-08-24", -1750), [("santander", "2026-08-24", 1750)]),
    (("santander", "2026-09-17", -1500), [("santander", "2026-09-17", 1500)]),
    (("santander", "2026-09-21", -2100), [("santander", "2026-09-21", 2100)]),
    (("credito_santander", "2026-09-25", -3353), [("santander", "2026-09-25", v) for v in (541, 541, 541, 542, 550)] + [("santander", "2026-09-28", 541)]),
    (("santander", "2026-09-29", -5450), [("santander", "2026-09-29", 2725)]),
    (("bankinter", "2026-10-11", -10000), [("santander", "2026-10-09", 10000)]),
    (("santander", "2026-10-15", -7994), [("santander", "2026-10-15", v) for v in (1500, 1580)]),
    (("bankinter_cc", "2026-10-27", -9990), [("santander", "2026-10-27", 5000)]),
    (("santander", "2026-11-18", -1250), [("santander", "2026-11-18", 1250)]),
]

con, cur = R.ligar(readonly=False)
def q(s, p=()):
    cur.execute(s, p)
    return cur.fetchall() if cur.description else []
cat = {r["nome"]: r["id"] for r in q("select id, nome from categorias")}
INTERNAS = [cat["Transferências Internas"], cat["Créditos"]]

def por_mes(tabela):
    return {r["m"]: (r["e"], r["s"]) for r in q(f"""select to_char(data,'YYYY-MM') m, sum(greatest(valor,0))::int e, sum(least(valor,0))::int s from {tabela}
        where data >= '2026-05-01' and not (coalesce(categoria_id,0) = any(%s)) and conta <> 'x' group by 1 order by 1""", (INTERNAS + [cat["Operações de Capital"]],))}

# ── copia de seguranca ──
copia = {t: q(f"select * from {t}") for t in ("transacoes", "facturas_cartao", "saldos_conta", "snapshots_saldo", "importacoes", "extratos_sem_movimentos", "devolucoes")}
if GRAVAR:
    f = os.path.join(R.RAIZ, "data", f"financas.backup-devolucoes-{dt.datetime.now():%Y%m%d-%H%M}.json")
    json.dump(copia, open(f, "w"), default=str, ensure_ascii=False)
    print("copia:", f, {k: len(v) for k, v in copia.items()})
antes = por_mes("transacoes_liquidas")

# ── 1. valores do banco ──
for i, (atual, banco) in VALORES_DO_BANCO.items():
    cur.execute("update transacoes set valor = %s where id = %s and valor = %s", (banco, i, atual)); assert cur.rowcount == 1, i

# ── 2. linha repetida do BPI (o extracto so tem a de 09/10) ──
cur.execute("delete from transacoes where id = 3362 and conta = 'bpi' and data = '2026-09-09' and valor = -1500"); assert cur.rowcount == 1

# ── 3. cartao Bankinter 01/08 a 23/12, nunca importado ──
ex = R.relevantes(cur, R.todos_os_extractos())
bk = next(e for e in ex if e["conta"] == "bankinter_cc" and e["periodo"] == (dt.date(2026, 8, 1), dt.date(2026, 12, 23)))
imp = q("""insert into importacoes (nome_ficheiro, tipo, banco, num_transacoes, hash_ficheiro, importada_em, periodo_inicio, periodo_fim)
           values (%s, 'ia', 'bankinter_cc', 3, %s, now(), '2026-08-01', '2026-12-23') returning id""",
        (os.path.basename(bk["ficheiro"]), hashlib.sha256(open(bk["ficheiro"], "rb").read()).hexdigest()))[0]["id"]
cur.execute("""update transacoes set valor = -9990, data_processamento = '2026-10-29', importada = true, importacao_id = %s, notas = 'No extracto: CLUBEFINAN JORNADAFIN'
               where id = 3364 and valor = -5000""", (imp,)); assert cur.rowcount == 1
def inserir(data, desc, valor, conta, categoria, importacao, dp=None, id_=None):
    cols = dict(data=data, descricao=desc, valor=valor, conta=conta, categoria_id=categoria, importada=True, importacao_id=importacao, tipo="normal", data_processamento=dp)
    if id_: cols["id"] = id_
    return q(f"insert into transacoes ({','.join(cols)}) values ({','.join(['%s'] * len(cols))}) returning id", tuple(cols.values()))[0]["id"]
for d, v in (("2026-11-20", -13), ("2026-12-20", -12)):
    inserir(d, "I.SELO UTILIZACAO CREDITO", v, "bankinter_cc", cat["Imposto Selo Cartão"], imp, d)

# ── 4. repor o que falta face aos extractos ──
ev = [json.loads(r["payload_json"]) for r in q("select payload_json from eventos_financeiros where tipo = 'transacao_apagada' order by timestamp desc")]
existe_imp = {r["id"] for r in q("select id from importacoes")}
ids_vivos = {r["id"] for r in q("select id from transacoes")}
repostas, novas = [], []
for conta, r in R.reconciliar(cur, ex).items():
    for d, v, desc, f in r["faltam"]:
        c = [p for p in ev if p["conta"] == conta and p["valor_centimos"] == v and p["transacao_id"] not in ids_vivos and abs((dt.date.fromisoformat(p["data"]) - d).days) <= 5]
        c.sort(key=lambda p: (-(R.semelhanca(p["descricao"], desc) >= 0.3), abs((dt.date.fromisoformat(p["data"]) - d).days)))
        if c:
            p = c[0]; i = p["transacao_id"]; ids_vivos.add(i)
            o = q("select payload_json from eventos_financeiros where tipo = 'transacao_importada' and payload_json like %s limit 1", (f'%"transacao_id":{i},%',))
            im = json.loads(o[0]["payload_json"]).get("importacao_id") if o else None
            categoria = p["categoria_id"]
            if "JOAO FRANCISCO" in p["descricao"]: categoria = cat["Transferências para Terceiros"] if v < 0 else cat["Transferências"]
            inserir(p["data"], p["descricao"], v, conta, categoria, im if im in existe_imp else None, None, i)
            repostas.append((conta, str(d), v, p["descricao"][:40], im))
        else:
            irma = q("select categoria_id from transacoes where conta = %s and descricao ilike %s and categoria_id is not null order by data desc limit 1", (conta, desc[:32] + "%"))
            e = next(e for e in ex if e["ficheiro"] == f)
            im = q("select id from importacoes where banco = %s and periodo_inicio = %s and periodo_fim = %s", (conta, *e["periodo"]))
            i = inserir(d, desc, v, conta, irma[0]["categoria_id"] if irma else None, im[0]["id"] if im else None)
            cur.execute("update transacoes set factura_cartao_id = (select id from facturas_cartao where cartao = %s and data_fecho = %s) where id = %s", (conta, e["periodo"][1], i))
            novas.append((conta, str(d), v, desc[:40], irma and irma[0]["categoria_id"]))
print(f"repostas {len(repostas)} | sem importacao: {[x for x in repostas if not x[4]]}\nnunca importadas: {novas}")

# ── 5. facturas = divida no fecho do extracto ──
cur.execute("""update facturas_cartao f set valor_centimos = -s.saldo_centimos from snapshots_saldo s
               where s.conta = f.cartao and s.data = f.data_fecho and s.origem = 'extracto' and f.cartao in ('cetelem','credito_santander') and f.valor_centimos <> -s.saldo_centimos""")
print("facturas corrigidas", cur.rowcount)
# meses dados como "sem movimentos" que afinal tem extracto em falta ou movimentos
cur.execute("delete from extratos_sem_movimentos where (conta, mes) in (('cetelem','2026-02'),('trade_republic','2026-04'),('bankinter_cc','2026-10'))"); print("marcas retiradas", cur.rowcount)

# ── 6. ligacoes ──
usadas = set()
def achar(c, d, v):
    r = [x for x in q("select id, descricao, categoria_id from transacoes where conta = %s and data = %s and valor = %s order by id", (c, d, v)) if x["id"] not in usadas]
    assert r, (c, d, v)
    if len(r) > 1: print("   varias candidatas:", c, d, v, [x["descricao"][:40] for x in r])
    return r[0]
n = 0
for desp, devs in LIGACOES:
    a = achar(*desp); usadas.add(a["id"]); falta = -desp[2]; nomes = []
    assert a["categoria_id"] not in INTERNAS, a
    for x in devs:
        b = achar(*x); usadas.add(b["id"]); assert b["categoria_id"] not in INTERNAS, b
        v = min(falta, x[2]); falta -= v; n += 1; nomes.append(b["descricao"][-26:])
        cur.execute("insert into devolucoes (devolucao_id, despesa_id, valor_centimos) values (%s,%s,%s)", (b["id"], a["id"], v))
    print(f"   {desp[1]} {a['descricao'][:38]:38} {R.eur(desp[2]):>9} -> tua parte {R.eur(falta):>7}  {nomes}")
print("ligacoes", n)

# ── verificacao ──
for conta, r in R.reconciliar(cur, ex).items():
    print(f"{conta:18} faltam {len(r['faltam'])} | a mais {[(str(t['data']), t['valor'], t['descricao'][:25]) for t in r['sobram']]}")
snaps = q("select conta, data, saldo_centimos from snapshots_saldo where origem = 'extracto' and conta in ('santander','bankinter','bpi','trade_republic') order by conta, data")
for a, b in zip(snaps, snaps[1:]):
    if a["conta"] == b["conta"]:
        s = q("select coalesce(sum(valor),0)::int s from transacoes where conta = %s and data > %s and data <= %s", (a["conta"], a["data"], b["data"]))[0]["s"]
        if a["saldo_centimos"] + s != b["saldo_centimos"]: print("   nao fecha:", a["conta"], a["data"], b["data"], R.eur(a["saldo_centimos"] + s - b["saldo_centimos"]))
depois = por_mes("transacoes_liquidas")
print("mes       entradas antes/depois        saidas antes/depois")
for m in depois: print(m, *(R.eur(x) for x in (antes[m][0], depois[m][0], antes[m][1], depois[m][1])), "| resultado", R.eur(sum(depois[m]) - sum(antes[m])))
if GRAVAR:
    payload = json.dumps({"em": dt.datetime.now().isoformat(), "nunca_importadas": len(novas) + 3, "repostas": len(repostas), "ligacoes": n, "script": "repor_linhas_apagadas.py"}, sort_keys=True)
    cur.execute("insert into eventos_financeiros (tipo, timestamp, payload_json, hash_payload, source, aplicado_em) values ('reposicao_extractos', now(), %s, %s, 'reconciliacao', now())", (payload, hashlib.sha256(payload.encode()).hexdigest()))
    con.commit(); print("GRAVADO")
else:
    con.rollback(); print("SIMULACAO: nada gravado")
