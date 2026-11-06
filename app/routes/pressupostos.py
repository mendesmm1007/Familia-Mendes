from flask import Blueprint, render_template

bp = Blueprint('pressupostos', __name__)


@bp.route('/pressupostos')
def index():
    return render_template('pressupostos.html')
