// Autenticação — valida que o pedido traz uma sessão de utilizador Supabase válida.
// Rejeita a anon key (role != 'authenticated'). Validação via /auth/v1/user
// (robusta a qualquer esquema de assinatura; o JWKS/secret fica do lado do Supabase).
export async function verificarAuth(req: Request): Promise<boolean> {
  const header = req.headers.get('Authorization') ?? '';
  const token = header.replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !anon) return false;
  try {
    const r = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: anon, Authorization: `Bearer ${token}` },
    });
    if (!r.ok) return false;
    const u = await r.json();
    return Boolean(u?.id) && u.role === 'authenticated' && u.aud === 'authenticated';
  } catch (_) {
    return false;
  }
}
