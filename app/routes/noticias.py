from flask import Blueprint, redirect, render_template

bp = Blueprint('noticias', __name__)


@bp.route('/pesquisa')
def pesquisa():
    return render_template('pesquisa.html')


@bp.route('/noticias')
def index():
    return redirect('/pesquisa?tab=noticias', code=301)
