// Config + gate de autenticacao + shim de fetch para a Edge Function Supabase.
window.SUPABASE_FN_BASE = 'https://rwavodxbzxwvfyoxwqqn.supabase.co/functions/v1/api';
window.SUPABASE_URL = 'https://rwavodxbzxwvfyoxwqqn.supabase.co';
window.SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJ3YXZvZHhienh3dmZ5b3h3cXFuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzczNjkwNDAsImV4cCI6MjA5Mjk0NTA0MH0._2-TCz3BZGpcwiL49k_ZHAk79J_d3kHvIJs18vhlovs';
(function () {
  function token() { return localStorage.getItem('fm_token'); }
  var isLogin = location.pathname === '/login' || location.pathname.indexOf('/login') === 0 || location.pathname.endsWith('login.html');
  if (!token() && !isLogin) { location.replace('/login'); return; }

  var orig = window.fetch.bind(window);
  window.fetch = function (url, opts) {
    try {
      if (typeof url === 'string' && url.indexOf('/api/') === 0) {
        var novo = window.SUPABASE_FN_BASE + url.slice(4);
        opts = opts || {};
        var t = token();
        opts.headers = Object.assign({}, opts.headers || {}, {
          apikey: window.SUPABASE_ANON,
          Authorization: 'Bearer ' + (t || window.SUPABASE_ANON)
        });
        return orig(novo, opts).then(function (r) {
          if (r.status === 401) { localStorage.removeItem('fm_token'); location.replace('/login'); }
          return r;
        });
      }
    } catch (e) {}
    return orig(url, opts);
  };
  window.fmLogout = function () {
    localStorage.removeItem('fm_token');
    localStorage.removeItem('fm_refresh');
    location.replace('/login');
  };
})();
