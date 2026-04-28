from flask import Blueprint, render_template

bp = Blueprint('auditoria', __name__)


@bp.route('/auditoria')
def index():
    return render_template('auditoria.html')
