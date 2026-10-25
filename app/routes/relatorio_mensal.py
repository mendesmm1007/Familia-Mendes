from flask import Blueprint, redirect

bp = Blueprint('relatorio_mensal', __name__)


@bp.route('/relatorio-mensal')
def index():
    return redirect('/?tab=relatorio', code=301)
