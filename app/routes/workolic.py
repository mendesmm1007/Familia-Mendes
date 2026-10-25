from flask import Blueprint, redirect

bp = Blueprint('workolic', __name__)


@bp.route('/workolic')
def index():
    return redirect('/pesquisa?tab=documentos', code=301)
