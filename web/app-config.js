// Config + shim de fetch: reescreve /api/* para a Edge Function Supabase.
window.SUPABASE_FN_BASE = 'https://rwavodxbzxwvfyoxwqqn.supabase.co/functions/v1/api';
window.SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJ3YXZvZHhienh3dmZ5b3h3cXFuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzczNjkwNDAsImV4cCI6MjA5Mjk0NTA0MH0._2-TCz3BZGpcwiL49k_ZHAk79J_d3kHvIJs18vhlovs';
(function(){
  const orig = window.fetch.bind(window);
  window.fetch = function(url, opts){
    try{
      if (typeof url === 'string' && url.indexOf('/api/') === 0){
        const novo = window.SUPABASE_FN_BASE + url.slice(4);
        opts = opts || {};
        opts.headers = Object.assign({}, opts.headers || {}, {apikey: window.SUPABASE_ANON, Authorization: 'Bearer ' + window.SUPABASE_ANON});
        return orig(novo, opts);
      }
    }catch(e){}
    return orig(url, opts);
  };
})();
