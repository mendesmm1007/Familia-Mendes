// Cliente Postgres partilhado (Supabase) para Deno.
// Usa SUPABASE_DB_URL (injectada automaticamente pelo runtime das Edge Functions).
// Em Edge Functions deve usar-se a connection string do pooler (Supavisor).
import postgres from 'https://deno.land/x/postgresjs@v3.4.5/mod.js';

const connString =
  Deno.env.get('SUPABASE_DB_URL') ?? Deno.env.get('DATABASE_URL') ?? '';

if (!connString) {
  console.error('SUPABASE_DB_URL / DATABASE_URL nao definida.');
}

// prepare:false e recomendado com o pooler em modo transaction.
// max baixo: cada isolate abre poucas ligacoes -> menos pressao no pooler sob rajada
// (uma pagina dispara 10-17 pedidos em paralelo).
const _sql = postgres(connString, {
  prepare: false,
  max: 2,
  idle_timeout: 20,
  connect_timeout: 15,
});

// Wrapper tipado: o .d.ts do driver nao propaga bem o tipo das linhas, o que
// faz o noImplicitAny do Deno disparar em todos os callbacks. Tipamos aqui uma
// vez. Uso: const rows = await sql<MinhaRow[]>`SELECT ...`.
// O resultado tambem expoe `.count` (linhas afectadas em INSERT/UPDATE/DELETE).
export function sql<T extends readonly unknown[] = Record<string, unknown>[]>(
  strings: TemplateStringsArray,
  ...args: unknown[]
): Promise<T & { count: number }> {
  // deno-lint-ignore no-explicit-any
  return (_sql as any)(strings, ...args) as Promise<T & { count: number }>;
}
