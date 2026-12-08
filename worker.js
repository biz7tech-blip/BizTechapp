// BIZTECH elanlar API: Cloudflare Worker + Supabase (REST + Storage)
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_KEY, ADMIN_PASSWORD, SESSION_SECRET
// Vars:    ALLOWED_ORIGINS (vergüllə, məs: https://biztech.pages.dev,https://www.sizinsayt.az)
const BUCKET = 'ad-images', MAX_IMG = 5, MAX_BYTES = 2_000_000, DAY = 86400;
const FIELDS = ['title', 'kind', 'section', 'region', 'salary', 'price', 'description', 'phone', 'email', 'firstName', 'lastName', 'name'];
const LIM = { title: 120, description: 4000, default: 200 };
const enc = new TextEncoder();

const cors = (req, env) => {
  const o = req.headers.get('Origin') || '', ok = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const h = { 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'content-type,x-bz', 'Access-Control-Max-Age': '86400' };
  if (o && ok.includes(o)) { h['Access-Control-Allow-Origin'] = o; h['Access-Control-Allow-Credentials'] = 'true'; }
  return h;
};
const json = (req, env, data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors(req, env), ...extra } });

const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hmac = async (secret, msg) => b64u(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), enc.encode(msg)));
const same = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
const cookie = req => Object.fromEntries((req.headers.get('Cookie') || '').split(/;\s*/).map(c => c.split('=')).filter(c => c[0]).map(c => [c[0], c.slice(1).join('=')]));
async function isAdmin(req, env) {
  const t = cookie(req).bz_admin; if (!t || !env.SESSION_SECRET) return false;
  const [exp, sig] = t.split('.'); if (!exp || !sig || +exp < Date.now() / 1000) return false;
  return same(sig, await hmac(env.SESSION_SECRET, exp));
}

const sb = (env, path, init = {}) => fetch(env.SUPABASE_URL + path, { ...init, headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: 'Bearer ' + env.SUPABASE_SERVICE_KEY, ...(init.headers || {}) } });
const rest = async (env, path, init = {}) => { const r = await sb(env, '/rest/v1/' + path, { ...init, headers: { 'content-type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } }); if (!r.ok) throw new Error('db ' + r.status); return r.status === 204 ? null : r.json(); };
const pub = a => ({ id: a.id, title: a.title, kind: a.kind, section: a.section, region: a.region, date: (a.created_at || '').slice(0, 10), salary: a.salary, price: a.price, description: a.description, phone: a.phone, name: a.name || [a.first_name, a.last_name].filter(Boolean).join(' '), images: a.images });
const full = a => ({ ...pub(a), email: a.email, firstName: a.first_name, lastName: a.last_name, status: a.status, createdAt: a.created_at, reviewedAt: a.reviewed_at });
const clean = (v, k) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, LIM[k] || LIM.default);
const row = f => ({ title: f.title, kind: f.kind, section: f.section, region: f.region, salary: f.salary || null, price: f.price || null, description: f.description, phone: f.phone, email: f.email, first_name: f.firstName, last_name: f.lastName, name: f.name });

// ---- ümumi KV (tərəfdaş işləri, anket sifarişləri, sayt məlumatı) ----
const OPEN_W = ['pleads', 'anketler'], PART_R = ['jobs', 'pleads'], ID_OK = /^[\w.-]{1,80}$/;
const kvRows = (env, c) => rest(env, `kv?c=eq.${encodeURIComponent(c)}&select=id,data&limit=5000`);
async function partnerOk(env, pc, ph) {
  if (!pc || !ph) return false;
  const r = await sb(env, '/rest/v1/kv?c=eq.site&id=eq.data&select=data->partners'), j = r.ok ? await r.json() : [];
  const list = (j[0] && j[0].partners) || [];
  return list.some(p => String(p.code).toUpperCase() === String(pc).toUpperCase() && p.hash && p.hash === ph && p.active !== false);
}
async function readScope(req, env, c, q) {
  if (await isAdmin(req, env)) return 'all';
  if (PART_R.includes(c) && await partnerOk(env, q.get('pc'), q.get('ph'))) return String(q.get('pc')).toUpperCase();
  return null;
}
const shape = (c, rows, scope) => rows.map(r => {
  if (scope === 'all') return r;
  if (c === 'jobs') return String((r.data || {}).pc).toUpperCase() === scope ? r : null;
  const es = ((r.data || {}).entries || []).filter(e => String(e.pc).toUpperCase() === scope); return es.length ? { id: r.id, data: { entries: es } } : null;
}).filter(Boolean);
const isJpg = u8 => u8[0] === 0xff && u8[1] === 0xd8;

async function putImages(env, id, images) {
  let n = 0;
  for (const im of images.slice(0, MAX_IMG)) {
    const bin = Uint8Array.from(atob(String(im.data || '')), c => c.charCodeAt(0));
    if (!bin.length || bin.length > MAX_BYTES || !isJpg(bin)) continue;
    const r = await sb(env, `/storage/v1/object/${BUCKET}/${id}/${n}.jpg`, { method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-upsert': 'true' }, body: bin });
    if (r.ok) n++;
  }
  return n;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), a = url.searchParams.get('a') || '';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req, env) });
    try {
      if (req.method === 'GET' && a === 'list') {
        const rows = await rest(env, 'ads?status=eq.approved&order=created_at.desc&limit=500');
        return json(req, env, { ok: true, ads: rows.map(pub) });
      }
      if (req.method === 'GET' && a === 'img') {
        const id = url.searchParams.get('id') || '', n = +url.searchParams.get('n') || 0;
        if (!/^[0-9a-f-]{36}$/.test(id) || n < 0 || n >= MAX_IMG) return json(req, env, { ok: false }, 404);
        if (!(await isAdmin(req, env))) { const r = await rest(env, `ads?id=eq.${id}&status=eq.approved&select=id`); if (!r.length) return json(req, env, { ok: false }, 404); }
        const r = await sb(env, `/storage/v1/object/${BUCKET}/${id}/${n}.jpg`);
        if (!r.ok) return json(req, env, { ok: false }, 404);
        return new Response(r.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400', ...cors(req, env) } });
      }
      if (req.method === 'GET' && a === 'me') {
        const admin = await isAdmin(req, env), out = { ok: true, admin, configured: !!(env.ADMIN_PASSWORD && env.SESSION_SECRET), mail: false };
        if (admin) out.pending = (await rest(env, 'ads?status=eq.pending&select=id')).length;
        return json(req, env, out);
      }
      if (req.method === 'GET' && a === 'site-data') {
        const r = await sb(env, '/rest/v1/kv?c=eq.site&id=eq.data&select=data');
        return new Response(r.body, { status: r.ok ? 200 : 500, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=30', ...cors(req, env) } });
      }
      if (req.method === 'GET' && a === 'db-list') {
        const c = url.searchParams.get('c') || '', scope = await readScope(req, env, c, url.searchParams);
        if (!scope) return json(req, env, { ok: false, error: 'İcazə yoxdur' }, 403);
        return json(req, env, { ok: true, docs: shape(c, await kvRows(env, c), scope) });
      }
      if (req.method === 'GET' && a === 'db-get') {
        const c = url.searchParams.get('c') || '', id = url.searchParams.get('id') || '';
        if (!ID_OK.test(id) || !(OPEN_W.includes(c) || await isAdmin(req, env))) return json(req, env, { ok: false, error: 'İcazə yoxdur' }, 403);
        const r = await rest(env, `kv?c=eq.${encodeURIComponent(c)}&id=eq.${encodeURIComponent(id)}&select=data`);
        return json(req, env, { ok: true, doc: r[0] ? r[0].data : null });
      }
      if (req.method !== 'POST' && a !== 'admin-list') return json(req, env, { ok: false, error: 'Metod dəstəklənmir' }, 405);
      if (req.method === 'POST' && !req.headers.get('x-bz')) return json(req, env, { ok: false, error: 'Yanlış sorğu' }, 400);

      if (a === 'db-set' || a === 'db-delete') {
        const t = await req.text(); if (t.length > 3_000_000) return json(req, env, { ok: false, error: 'Çox böyükdür' }, 413);
        const b = JSON.parse(t), c = String(b.c || ''), id = String(b.id || ''), admin = await isAdmin(req, env);
        if (!ID_OK.test(c) || !ID_OK.test(id) || !(admin || (OPEN_W.includes(c) && a === 'db-set' && t.length < 200_000 && id.length >= 8))) return json(req, env, { ok: false, error: 'İcazə yoxdur' }, 403);
        if (a === 'db-delete') await sb(env, `/rest/v1/kv?c=eq.${encodeURIComponent(c)}&id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
        else await rest(env, 'kv?on_conflict=c,id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ c, id, data: b.data, updated_at: new Date().toISOString() }) });
        return json(req, env, { ok: true });
      }
      if (a === 'site-save') {
        if (!(await isAdmin(req, env))) return json(req, env, { ok: false, error: 'Giriş tələb olunur.' }, 401);
        const t = await req.text(); if (!t.startsWith('{"data":')) return json(req, env, { ok: false, error: 'Yanlış format' }, 400);
        const r = await sb(env, '/rest/v1/kv?on_conflict=c,id', { method: 'POST', headers: { 'content-type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, body: '{"c":"site","id":"data",' + t.slice(1) });
        return json(req, env, { ok: r.ok }, r.ok ? 200 : 500);
      }
      if (a === 'submit') {
        const body = await req.json(), f = {}; FIELDS.forEach(k => f[k] = clean(body[k], k));
        if (f.title.length < 5 || !f.kind || !f.region || f.description.length < 10) return json(req, env, { ok: false, error: 'Məlumatlar natamamdır.' }, 400);
        const [created] = await rest(env, 'ads', { method: 'POST', body: JSON.stringify({ ...row(f), status: 'pending', images: 0 }) });
        const n = await putImages(env, created.id, Array.isArray(body.images) ? body.images : []);
        if (n) await rest(env, `ads?id=eq.${created.id}`, { method: 'PATCH', body: JSON.stringify({ images: n }) });
        return json(req, env, { ok: true });
      }
      if (a === 'login') {
        const { password } = await req.json();
        if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) return json(req, env, { ok: false, error: 'Admin parolu təyin edilməyib.' }, 500);
        if (!same(String(password || ''), env.ADMIN_PASSWORD)) return json(req, env, { ok: false, error: 'Parol səhvdir.' }, 401);
        const exp = String(Math.floor(Date.now() / 1000) + 7 * DAY), sig = await hmac(env.SESSION_SECRET, exp);
        return json(req, env, { ok: true }, 200, { 'Set-Cookie': `bz_admin=${exp}.${sig}; Path=/; Max-Age=${7 * DAY}; HttpOnly; Secure; SameSite=None` });
      }
      if (a === 'logout') return json(req, env, { ok: true }, 200, { 'Set-Cookie': 'bz_admin=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None' });

      if (!(await isAdmin(req, env))) return json(req, env, { ok: false, error: 'Giriş tələb olunur.' }, 401);
      if (a === 'admin-list') {
        const rows = await rest(env, 'ads?order=created_at.desc&limit=1000'), counts = { pending: 0, approved: 0, rejected: 0 };
        rows.forEach(r => { if (counts[r.status] != null) counts[r.status]++; });
        return json(req, env, { ok: true, ads: rows.map(full), counts });
      }
      const b = await req.json(), id = String(b.id || '');
      if (!/^[0-9a-f-]{36}$/.test(id)) return json(req, env, { ok: false, error: 'Yanlış ID' }, 400);
      if (a === 'admin-status') {
        if (!['pending', 'approved', 'rejected'].includes(b.status)) return json(req, env, { ok: false, error: 'Yanlış status' }, 400);
        await rest(env, `ads?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ status: b.status, reviewed_at: new Date().toISOString() }) });
        return json(req, env, { ok: true });
      }
      if (a === 'admin-update') {
        const f = {}; FIELDS.forEach(k => { if (b.fields && k in b.fields) f[k] = clean(b.fields[k], k); });
        const patch = {}; Object.entries(row(f)).forEach(([k, v]) => { if (v !== undefined) patch[k] = v; });
        const [cur] = await rest(env, `ads?id=eq.${id}`), keep = new Set((b.keepImages || []).map(Number));
        if (cur && Array.isArray(b.keepImages) && keep.size !== cur.images) {
          // kept şəkilləri yenidən nömrələ
          const kept = []; for (const i of [...keep].sort()) { const r = await sb(env, `/storage/v1/object/${BUCKET}/${id}/${i}.jpg`); if (r.ok) kept.push(new Uint8Array(await r.arrayBuffer())); }
          await sb(env, `/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: Array.from({ length: cur.images }, (_, i) => `${id}/${i}.jpg`) }) });
          for (let i = 0; i < kept.length; i++) await sb(env, `/storage/v1/object/${BUCKET}/${id}/${i}.jpg`, { method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-upsert': 'true' }, body: kept[i] });
          patch.images = kept.length;
        }
        if (Object.keys(patch).length) await rest(env, `ads?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
        return json(req, env, { ok: true });
      }
      if (a === 'admin-delete') {
        const [cur] = await rest(env, `ads?id=eq.${id}`);
        if (cur && cur.images) await sb(env, `/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: Array.from({ length: cur.images }, (_, i) => `${id}/${i}.jpg`) }) });
        await rest(env, `ads?id=eq.${id}`, { method: 'DELETE' });
        return json(req, env, { ok: true });
      }
      return json(req, env, { ok: false, error: 'Naməlum əməliyyat' }, 404);
    } catch (e) { return json(req, env, { ok: false, error: 'Server xətası' }, 500); }
  }
};
