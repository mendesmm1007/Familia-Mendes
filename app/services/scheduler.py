"""Scheduler para atualização automática de preços e notícias."""
from apscheduler.schedulers.background import BackgroundScheduler
from datetime import datetime
import logging

logger = logging.getLogger('financas.scheduler')

_scheduler = None


def init_scheduler(app):
    """Inicializa o scheduler com a app Flask."""
    global _scheduler

    if _scheduler is not None:
        return

    _scheduler = BackgroundScheduler(daemon=True)

    # Atualizar preços a cada 5 minutos
    _scheduler.add_job(
        func=lambda: _atualizar_precos(app),
        trigger='interval',
        minutes=5,
        id='atualizar_precos',
        replace_existing=True,
    )

    # Atualizar notícias a cada 30 minutos
    _scheduler.add_job(
        func=lambda: _atualizar_noticias(app),
        trigger='interval',
        minutes=30,
        id='atualizar_noticias',
        replace_existing=True,
    )

    _scheduler.start()
    logger.info('Scheduler iniciado: preços (5min), notícias (30min)')


def _em_horario_mercado():
    """Verifica se estamos em horário razoável para buscar preços (7h-23h UTC)."""
    hora = datetime.utcnow().hour
    return 7 <= hora <= 23


def _atualizar_precos(app):
    """Job: atualiza preços de todos os ativos."""
    if not _em_horario_mercado():
        return

    try:
        with app.app_context():
            from ..models import Ativo
            from .market_data import obter_precos, obter_taxa_cambio

            ativos = Ativo.query.filter_by(ativo=True).all()
            tickers = [a.ticker for a in ativos]
            if tickers:
                obter_precos(tickers)
                obter_taxa_cambio()
    except Exception as e:
        logger.error(f'Erro ao atualizar preços: {e}')


def _atualizar_noticias(app):
    """Job: atualiza feed de notícias."""
    try:
        with app.app_context():
            from ..models import Ativo
            from .news import obter_noticias

            tickers = [a.ticker for a in Ativo.query.filter_by(ativo=True).all()]
            obter_noticias(tickers)
    except Exception as e:
        logger.error(f'Erro ao atualizar notícias: {e}')
