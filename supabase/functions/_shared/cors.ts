// Cabecalhos CORS partilhados. O frontend (Vercel) e origem distinta da Edge Function.
export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
};

export function preflight(): Response {
  return new Response('ok', { headers: corsHeaders });
}
