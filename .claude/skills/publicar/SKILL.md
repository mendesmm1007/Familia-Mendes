---
name: publicar
description: Publica alterações da app Família Mendes (build do frontend, verificação da Edge Function, validação dos extractos, commit e push, deploy manual da Edge Function e confirmação do _health). Usar quando o utilizador pede /publicar ou para publicar/fazer deploy das alterações deste projecto.
---

# Publicar

Correr na raiz do projecto. Parar no primeiro passo que falhe, explicar o erro numa frase e corrigir antes de continuar.

1. **Ver o que mudou**: `git status --short` (ignorar `supabase/.temp/`). Nunca adicionar `.env`, `data/`, `*.db*`.
2. **Frontend** (se mudou `templates/` ou `app/static/`): `.venv/bin/python scripts/build_frontend.py`. Para JS novo ou alterado: `node --check <ficheiro>`.
3. **Edge Function** (se mudou `supabase/functions/`): `~/.deno/bin/deno check supabase/functions/api/index.ts`. Actualizar a `versao` do `_health` em `supabase/functions/api/index.ts` para `AAAA-MM-DD-<tema curto>`.
4. **Extractos** (se mudou `importacao.ts`, `extratos_conhecidos.ts` ou `templates/importar.html`): `scripts/validar_extratos.sh` tem de dar todos OK (o hook pre-push volta a correr).
5. **IA** (se mudou `_shared/categorizador.ts` ou `routes/pesquisa.ts`): correr a skill `avaliar` e comparar com a referência.
6. **Commit e push** (sem pedir confirmação, regra do utilizador): `git add` só dos ficheiros da alteração (incluir `web/` se houve build), mensagem `feat|fix|docs: ...` em PT sem acentos, com a linha de co-autoria do sistema; `git push origin main`.
7. **Deploy da Edge Function** (o GitHub Action não publica):
   ```bash
   set -a; source .env; set +a; npx --yes supabase@latest functions deploy api --project-ref rwavodxbzxwvfyoxwqqn --yes
   ```
8. **Confirmar**: com a chave pública de `web/app-config.js`:
   ```bash
   K=$(grep -oE "eyJ[A-Za-z0-9_.-]+|sb_publishable_[A-Za-z0-9_-]+" web/app-config.js | head -1); curl -s https://rwavodxbzxwvfyoxwqqn.supabase.co/functions/v1/api/_health -H "apikey: $K"
   ```
   A `versao` tem de ser a do passo 3.
9. Reportar numa tabela curta: o que foi publicado, o que foi verificado e o que ficou por confirmar.
