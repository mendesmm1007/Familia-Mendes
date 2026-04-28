from flask import Blueprint, render_template

bp = Blueprint('checklist', __name__)


@bp.route('/checklist')
def index():
    return render_template('checklist.html')
