-- Agendamento do poller de email (gmail-sync) via pg_cron + pg_net.
-- Corre de 30 em 30 min, chamando a Edge Function com o CRON_SECRET no header.
--
-- PRÉ-REQUISITO (correr uma vez, NÃO versionar o valor real):
--   SELECT vault.create_secret('<CRON_SECRET aqui>', 'CRON_SECRET');
-- O mesmo valor tem de estar nos secrets da função:
--   supabase secrets set CRON_SECRET=<o mesmo valor>

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Remove agendamento anterior se existir (idempotente em re-runs).
SELECT cron.unschedule('gmail-sync-30min')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'gmail-sync-30min');

SELECT cron.schedule(
  'gmail-sync-30min',
  '*/30 * * * *',
  $$
  SELECT net.http_post(
    url     := 'https://rwavodxbzxwvfyoxwqqn.supabase.co/functions/v1/gmail-sync/run',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'CRON_SECRET')
               ),
    body    := '{}'::jsonb
  );
  $$
);
