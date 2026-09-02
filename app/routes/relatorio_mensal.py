from flask import Blueprint, render_template

bp = Blueprint('relatorio_mensal', __name__)


@bp.route('/relatorio-mensal')
def index():
    return render_template('relatorio_mensal.html')
