from flask import Blueprint, render_template

bp = Blueprint('importar', __name__)


@bp.route('/importar')
def index():
    return render_template('importar.html')
