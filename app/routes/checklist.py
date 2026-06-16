from flask import Blueprint, redirect

bp = Blueprint('checklist', __name__)


@bp.route('/checklist')
def index():
    # Pagina unificada em /importar; mantido para nao quebrar links/bookmarks antigos
    return redirect('/importar', code=301)
