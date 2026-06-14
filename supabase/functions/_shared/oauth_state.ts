// State OAuth stateless: assinado por HMAC-SHA256 com CRON_SECRET, com expiry.
// Evita criar tabela de states e protege o callback contra CSRF/forja.

function chaveSecreta(): string {
  return Deno.env.get('CRON_SECRET') ?? '';
}

async function hmac(msg: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(chaveSecreta()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Gera state válido por `ttlSegundos` (default 10 min).
export async function assinarState(ttlSegundos = 600): Promise<string> {
  const expiry = String(Date.now() + ttlSegundos * 1000);
  return `${expiry}.${await hmac(expiry)}`;
}

export async function verificarState(state: string | null): Promise<boolean> {
  if (!state) return false;
  const [expiry, sig] = state.split('.');
  if (!expiry || !sig) return false;
  if (Number(expiry) < Date.now()) return false;
  return (await hmac(expiry)) === sig;
}
