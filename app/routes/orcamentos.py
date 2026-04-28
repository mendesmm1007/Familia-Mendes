from flask import Blueprint, render_template

bp = Blueprint('orcamentos', __name__)


@bp.route('/orcamentos')
def index():
    return render_template('orcamentos.html')
