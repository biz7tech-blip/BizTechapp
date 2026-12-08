# BIZTECd

- `worker/`: Cloudflare Worker (elanlar, işlər, admin). Supabase cədvəlləri artıq qurulub (`supabase.sql`).
- `site/index.html`: sayt (Cloudflare Pages).
- `main` branch-ə hər push avtomatik yükləyir (`.github/workflows/deploy.yml`).

## Bir dəfəlik hazırlıq
1. Cloudflare → My Profile → API Tokens → "Edit Cloudflare Workers" şablonu ilə token yaradın (Pages üçün də icazə əlavə edin).
2. Cloudflare-da Pages layihəsini bir dəfə yaradın: `npx wrangler pages project create biztech --production-branch=main`.
3. GitHub → repo → Settings → Secrets and variables → Actions-a əlavə edin:
   `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SUPABASE_SERVICE_KEY`, `ADMIN_PASSWORD`, `SESSION_SECRET`.
4. `worker/wrangler.toml` içində `ALLOWED_ORIGINS` sahəsinə Pages ünvanını yazın, push edin.
5. Saytda `#admin` ilə girib bir dəfə Yadda saxla basın.
