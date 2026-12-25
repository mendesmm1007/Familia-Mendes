// Volta a imputar os pagamentos dos cartoes, o saldo do cartao Bankinter e os pares de
// transferencias, com o mesmo codigo que corre em cada importacao.
// Uso: SUPABASE_DB_URL=... deno run -A scripts/processar_cartoes.ts
import { processarPagamentosCartoes } from '../supabase/functions/api/routes/pairing.ts';
import { recalcularSaldoBankinterCC } from '../supabase/functions/api/routes/importacao.ts';
import { pairingAutomatico } from '../supabase/functions/api/routes/transferencias.ts';
console.log(JSON.stringify(await processarPagamentosCartoes(), null, 1));
await recalcularSaldoBankinterCC();
const p = await (await pairingAutomatico()).json();
console.log('transferencias', { ...p, detalhe: undefined });
Deno.exit(0);
