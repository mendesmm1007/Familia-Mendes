from flask import Blueprint, render_template

bp = Blueprint('objetivos', __name__)


@bp.route('/objetivos')
def index():
    return render_template('objetivos.html')
