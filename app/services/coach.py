"""Coach Financeiro IA — 4-6 frases accionáveis (complementa narrativa.py).

narrativa.py  — texto longo mensal, cache por hash, para /financas
coach.py      — 4-6 frases curtas, sem cache, para Dashboard e /objetivos
"""
import json
from datetime import date
from ..config import Config
from .maslow import piramide_maslow
from .savings_rate import savings_rate
from .anomalias import anomalias_por_categoria
from .fire_networth import calcular_fundo_emergencia, projecao_fire
from .periodo import mes_financeiro_rotulo

MODEL = 'claude-haiku-4-5-20251001'


def _construir_contexto_coach(ano_mes: str) -> dict:
    pir = piramide_maslow(ano_mes)
    sr = savings_rate(ano_mes)
    anom = anomalias_por_categoria(meses=6)
    fe = calcular_fundo_emergencia()
    top_despesas = []
    for camada in pir.get('camadas', []):
        for cat in camada.get('top_categorias', []):
            top_despesas.append({'categoria': cat['nome'], 'valor': cat['valor']})
    top_despesas = sorted(top_despesas, key=lambda x: -x['valor'])[:4]
    try:
        fire = projecao_fire()
        anos_para_fi = fire.get('anos_para_fi')
        fire_number = fire.get('fire_number')
    except Exception:
        anos_para_fi = None
        fire_number = None
    return {
        'mes': ano_mes,
        'rendimento': pir.get('entradas', 0),
        'despesa': pir.get('saidas', 0),
        'taxa_poupanca_pct': sr.get('taxa'),
        'racio_hedonico_utilitario_pct': pir.get('racio_hu', {}).get('racio_pct'),
        'estado_hu': pir.get('racio_hu', {}).get('estado'),
        'saude_piramide': pir.get('saude'),
        'top_despesas': top_despesas,
        'anomalias': [
            {'categoria': a['categoria_nome'], 'z_score': a['z_score']}
            for a in anom[:3]
        ],
        'fundo_emergencia_pct': fe.get('progresso_pct'),
        'fire_anos_para_fi': anos_para_fi,
        'fire_number': fire_number,
    }


def gerar_coach(ano_mes: str = None) -> dict:
    if not ano_mes:
        ano_mes = mes_financeiro_rotulo(date.today())
    ctx = _construir_contexto_coach(ano_mes)
    api_key = Config.ANTHROPIC_API_KEY
    if api_key:
        try:
            import anthropic
            client = anthropic.Anthropic(api_key=api_key)
            system = (
                "És um coach de finanças pessoais português, directo e prático. "
                "Recebes métricas reais e escreves 4-6 frases accionáveis em PT-PT. "
                "Sem emojis, sem rodeios. Aponta 1-2 alavancas concretas com números. "
                "Cruza taxa de poupança, rácio hedónico/utilitário, top despesas e FIRE. "
                "Se houver anomalia grave, sinaliza. Tom firme mas construtivo."
            )
            user = (
                f"Métricas do mês {ano_mes}:\n\n"
                f"```json\n{json.dumps(ctx, indent=2, ensure_ascii=False, default=str)}\n```\n\n"
                "Escreve o conselho (4-6 frases, PT-PT)."
            )
            resp = client.messages.create(
                model=Config.ANTHROPIC_MODEL or MODEL,
                max_tokens=350,
                system=system,
                messages=[{'role': 'user', 'content': user}],
            )
            return {'texto': resp.content[0].text.strip(), 'fonte': 'ia', 'contexto': ctx}
        except Exception as e:
            return {'texto': _heuristica(ctx), 'fonte': 'heuristica',
                    'aviso': str(e)[:120], 'contexto': ctx}
    return {'texto': _heuristica(ctx), 'fonte': 'heuristica', 'contexto': ctx}


def _heuristica(ctx: dict) -> str:
    linhas = []
    taxa = ctx.get('taxa_poupanca_pct')
    rendimento = ctx.get('rendimento', 0)
    if not rendimento:
        return 'Ainda não há rendimentos registados neste mês. Importa ou regista as entradas para o coach poder analisar.'
    if taxa is None:
        pass
    elif taxa < 0:
        linhas.append(f"Estás a gastar mais do que recebes este mês (taxa de poupança {taxa:.0f}%). Prioridade imediata: travar despesas variáveis.")
    elif taxa < 10:
        linhas.append(f"Taxa de poupança em {taxa:.0f}% — muito abaixo dos 20% recomendados. Identifica a maior despesa variável e corta primeiro aí.")
    elif taxa < 20:
        linhas.append(f"Taxa de poupança em {taxa:.0f}% — abaixo dos 20%. Pequeno ajuste nas despesas discricionárias chega.")
    else:
        linhas.append(f"Boa taxa de poupança ({taxa:.0f}%). Canaliza o excedente para investir em vez de deixar parado.")
    top = ctx.get('top_despesas', [])
    if top:
        t = top[0]
        linhas.append(f"A maior fatia de despesa é {t['categoria']} (€{t['valor']:.0f}). É aqui que um corte tem maior impacto.")
    rhu = ctx.get('racio_hedonico_utilitario_pct')
    if rhu is not None and rhu > 35:
        linhas.append(f"Rácio hedónico/utilitário em {rhu:.0f}% (ideal 15-25%). Há margem para reduzir gastos por prazer sem afetar o essencial.")
    fe_pct = ctx.get('fundo_emergencia_pct')
    if fe_pct is not None and fe_pct < 100:
        linhas.append(f"Fundo de emergência a {fe_pct:.0f}% — prioriza completar antes de investimento extra.")
    anos_fi = ctx.get('fire_anos_para_fi')
    if anos_fi is not None:
        fire_n = ctx.get('fire_number', 0)
        linhas.append(f"Ao ritmo actual atinges independência financeira em ~{anos_fi} anos (objetivo €{fire_n:,.0f}). Aumentar a contribuição anual encurta isto.".replace(',', ' '))
    return ' '.join(linhas) if linhas else 'Sem dados suficientes para análise este mês.'
