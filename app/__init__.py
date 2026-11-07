from flask import Flask, request
from .config import Config
from .models import db, Categoria


CATEGORIAS_PADRAO = [
    # Saídas
    {'nome': 'Supermercado',      'tipo': 'saida',   'cor': '#10b981', 'icone': '🛒'},
    {'nome': 'Restaurantes',      'tipo': 'saida',   'cor': '#f59e0b', 'icone': '🍽️'},
    {'nome': 'Combustível',       'tipo': 'saida',   'cor': '#ef4444', 'icone': '⛽'},
    {'nome': 'Saúde',             'tipo': 'saida',   'cor': '#ec4899', 'icone': '🏥'},
    {'nome': 'Habitação',         'tipo': 'saida',   'cor': '#8b5cf6', 'icone': '🏠'},
    {'nome': 'Telecomunicações',  'tipo': 'saida',   'cor': '#6366f1', 'icone': '📱'},
    {'nome': 'Seguros',           'tipo': 'saida',   'cor': '#475569', 'icone': '🛡️'},
    {'nome': 'Lazer',             'tipo': 'saida',   'cor': '#f43f5e', 'icone': '🎭'},
    {'nome': 'Vestuário',         'tipo': 'saida',   'cor': '#a855f7', 'icone': '👕'},
    {'nome': 'Transportes',       'tipo': 'saida',   'cor': '#22d3ee', 'icone': '🚗'},
    {'nome': 'Educação',          'tipo': 'saida',   'cor': '#0ea5e9', 'icone': '📚'},
    {'nome': 'Levantamentos',     'tipo': 'saida',   'cor': '#94a3b8', 'icone': '🏧'},
    {'nome': 'Impostos',          'tipo': 'saida',   'cor': '#dc2626', 'icone': '🏛️'},
    {'nome': 'Subscrições',       'tipo': 'saida',   'cor': '#7c3aed', 'icone': '🔁'},
    {'nome': 'Comissões Bancárias','tipo': 'saida',   'cor': '#334155', 'icone': '🏦'},
    {'nome': 'Créditos',          'tipo': 'saida',   'cor': '#991b1b', 'icone': '💳'},
    {'nome': 'Transferências Internas', 'tipo': 'saida', 'cor': '#1e293b', 'icone': '🔄'},
    {'nome': 'Outros',            'tipo': 'saida',   'cor': '#64748b', 'icone': '📦'},
    # Entradas
    {'nome': 'Salário',           'tipo': 'entrada', 'cor': '#10b981', 'icone': '💼'},
    {'nome': 'Freelance',         'tipo': 'entrada', 'cor': '#22d3ee', 'icone': '💻'},
    {'nome': 'Dividendos',        'tipo': 'entrada', 'cor': '#fbbf24', 'icone': '📈'},
    {'nome': 'Rendas',            'tipo': 'entrada', 'cor': '#8b5cf6', 'icone': '🏠'},
    {'nome': 'Transferências',    'tipo': 'entrada', 'cor': '#6366f1', 'icone': '🔄'},
    {'nome': 'Reembolsos',        'tipo': 'entrada', 'cor': '#14b8a6', 'icone': '↩️'},
    {'nome': 'Outros',            'tipo': 'entrada', 'cor': '#64748b', 'icone': '💰'},
]


def seed_categorias():
    if Categoria.query.count() == 0:
        for cat in CATEGORIAS_PADRAO:
            db.session.add(Categoria(**cat))
        db.session.commit()


def create_app():
    app = Flask(
        __name__,
        template_folder='../templates',
        static_folder='static',
    )
    app.config.from_object(Config)

    db.init_app(app)

    # ── Autenticação HTTP Basic ──
    # Activa se AUTH_USER + AUTH_PASSWORD estão definidos.
    # Se AUTH_DISABLED=1, salta (útil para tests/dev local sem chatice).
    auth_user = app.config.get('AUTH_USER')
    auth_password = app.config.get('AUTH_PASSWORD')
    auth_disabled = app.config.get('AUTH_DISABLED')

    if auth_user and auth_password and not auth_disabled:
        from flask_httpauth import HTTPBasicAuth
        import hmac
        # Realm tem que ser ASCII puro (HTTP headers são latin-1)
        auth = HTTPBasicAuth(realm='Familia Mendes - Gestao Financeira')

        @auth.verify_password
        def _verify(username, password):
            if not username or not password:
                return None
            user_ok = hmac.compare_digest(username, auth_user)
            pwd_ok = hmac.compare_digest(password, auth_password)
            return auth_user if (user_ok and pwd_ok) else None

        @app.before_request
        def _exigir_auth():
            # Permite acesso a estáticos e healthcheck sem autenticação
            from flask import request as _req
            if _req.path.startswith('/static/') or _req.path == '/healthz' or _req.path == '/favicon.ico':
                return None
            # Forçar verificação
            return auth.login_required(lambda: None)()

    @app.route('/healthz')
    def _healthz():
        return {'status': 'ok'}, 200

    @app.context_processor
    def _inject_user():
        # Nome da conta para o footer da sidebar. Em dev (AUTH_DISABLED) nao ha
        # utilizador autenticado, dai o fallback.
        return {'app_user': app.config.get('AUTH_USER') or 'Alexandre'}

    from . import dev_safety
    with app.app_context():
        if dev_safety.dev_db_read_only:
            dev_safety.instalar_read_only(db.engine)
            print('[dev-safe] DEV_DB_READ_ONLY ativo: escritas na BD recusadas')
        if dev_safety.background_jobs_disabled:
            dev_safety.skip_job('create_all e seeds de arranque')
        else:
            db.create_all()
            seed_categorias()
            from .services.seed import seed_categorias_sistema, seed_contas_conhecidas
            seed_categorias_sistema()
            seed_contas_conhecidas()

    # Registar blueprints
    from .routes.dashboard import bp as dashboard_bp
    from .routes.financas import bp as financas_bp
    from .routes.categorias import bp as categorias_bp
    from .routes.pressupostos import bp as pressupostos_bp
    from .routes.revisao import bp as revisao_bp
    from .routes.importar import bp as importar_bp
    from .routes.investimentos import bp as investimentos_bp
    from .routes.noticias import bp as noticias_bp
    from .routes.api import bp as api_bp
    from .routes.historico import bp as historico_bp
    from .routes.extractos import bp as extractos_bp
    from .routes.checklist import bp as checklist_bp
    from .routes.portfolio import bp as portfolio_bp
    from .routes.auditoria import bp as auditoria_bp
    from .routes.orcamentos import bp as orcamentos_bp
    from .routes.objetivos import bp as objetivos_bp
    from .routes.workolic import bp as workolic_bp
    from .routes.casa import bp as casa_bp
    from .routes.relatorio_mensal import bp as relatorio_mensal_bp

    app.register_blueprint(dashboard_bp)
    app.register_blueprint(financas_bp)
    app.register_blueprint(categorias_bp)
    app.register_blueprint(pressupostos_bp)
    app.register_blueprint(revisao_bp)
    app.register_blueprint(importar_bp)
    app.register_blueprint(historico_bp)
    app.register_blueprint(extractos_bp)
    app.register_blueprint(checklist_bp)
    app.register_blueprint(portfolio_bp)
    app.register_blueprint(investimentos_bp)
    app.register_blueprint(noticias_bp)
    app.register_blueprint(auditoria_bp)
    app.register_blueprint(orcamentos_bp)
    app.register_blueprint(objetivos_bp)
    app.register_blueprint(workolic_bp)
    app.register_blueprint(casa_bp)
    app.register_blueprint(relatorio_mensal_bp)
    app.register_blueprint(api_bp)

    # Error handlers
    from flask import render_template_string, jsonify as _jsonify

    @app.errorhandler(404)
    def not_found(e):
        if request.path.startswith('/api/'):
            return _jsonify({'erro': 'Endpoint não encontrado'}), 404
        return render_template_string('''{% extends "base.html" %}{% set active_page = '' %}
{% block title %}404{% endblock %}{% block page_title %}Página não encontrada{% endblock %}
{% block content %}<div class="card" style="padding:60px;text-align:center;">
<div class="error-state-icon" style="margin:0 auto 16px;background:var(--bg-tertiary);color:var(--text-3);"><i data-lucide="search-x" style="width:20px;height:20px;"></i></div>
<div style="font-size:18px;font-weight:700;color:var(--text-1);margin-bottom:8px;">Página não encontrada</div>
<div style="font-size:13px;color:var(--text-3);margin-bottom:20px;">O endereço que procuras não existe.</div>
<a href="/" class="btn btn-primary">Voltar ao Dashboard</a>
</div>{% endblock %}'''), 404

    @app.errorhandler(500)
    def server_error(e):
        db.session.rollback()
        if request.path.startswith('/api/'):
            return _jsonify({'erro': 'Erro interno do servidor'}), 500
        return render_template_string('''{% extends "base.html" %}{% set active_page = '' %}
{% block title %}Erro{% endblock %}{% block page_title %}Erro interno{% endblock %}
{% block content %}<div class="card" style="padding:60px;text-align:center;">
<div class="error-state-icon" style="margin:0 auto 16px;"><i data-lucide="alert-circle" style="width:20px;height:20px;"></i></div>
<div style="font-size:18px;font-weight:700;color:var(--text-1);margin-bottom:8px;">Algo correu mal</div>
<div style="font-size:13px;color:var(--text-3);margin-bottom:20px;">Tenta recarregar a página.</div>
<a href="/" class="btn btn-primary">Voltar ao Dashboard</a>
</div>{% endblock %}'''), 500

    # Rollback automático em caso de erro na BD
    @app.teardown_appcontext
    def shutdown_session(exception=None):
        if exception:
            db.session.rollback()

    # Iniciar scheduler (apenas no processo principal, não no reloader)
    import os
    if dev_safety.background_jobs_disabled:
        dev_safety.skip_job('scheduler (APScheduler)')
    elif not app.debug or os.environ.get('WERKZEUG_RUN_MAIN') == 'true':
        try:
            from .services.scheduler import init_scheduler
            init_scheduler(app)
        except Exception:
            pass

    return app
