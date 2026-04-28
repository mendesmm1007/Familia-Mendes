from flask import Blueprint, render_template

bp = Blueprint('historico', __name__)


@bp.route('/historico')
def index():
    return render_template('historico.html')
