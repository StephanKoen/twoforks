import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { q, allow } from '../lib/db.js';
import { writeUp, change, convert, readPhotos, clean, searchWeb, s } from '../lib/ai.js';
import { readSite, peek } from '../lib/site.js';
import { keys, tell } from '../lib/push.js';

// The one-time code that opens the book the first time. Only its fingerprint is stored here.
const SETUP_HASH = process.env.SETUP_HASH || '40d326cfff1845573c7ce7726ea88b147d804cb6c53d7ee671f9959d54561f2e';
const DAYS = 180;
const kdf = promisify(scrypt);
const sha = t => createHash('sha256').update(String(t)).digest('hex');
const token = () => randomBytes(24).toString('base64url');
const fail = (status, message) => { throw Object.assign(new Error(message), { status, show: true }); };

async function hashPw(pw) { const salt = randomBytes(16); return salt.toString('hex') + ':' + (await kdf(pw, salt, 32)).toString('hex'); }
async function checkPw(pw, stored) { const [salt, h] = (stored || '00:' + '0'.repeat(64)).split(':'); return timingSafeEqual(await kdf(String(pw), Buffer.from(salt, 'hex'), 32), Buffer.from(h, 'hex')) && !!stored; }
const goodPw = pw => (typeof pw === 'string' && pw.length >= 8 && pw.length <= 200 ? pw : fail(400, 'Use a password of at least 8 characters.'));
const goodName = n => { const x = s(n, 40).trim(); return /^[\p{L}][\p{L} '-]*$/u.test(x) ? x : fail(400, 'Use a first name, letters only.'); };

const cookie = (req, v, age) => `tf=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${process.env.LOCAL ? '' : '; Secure'}`;
async function signIn(req, res, name) {
  const t = token();
  await q('delete from sessions where expires < now()');
  await q('insert into sessions values ($1,$2,now() + make_interval(days => $3))', [sha(t), name, DAYS]);
  res.setHeader('Set-Cookie', cookie(req, t, DAYS * 86400));
  return { state: 'ok', me: name };
}
const sessionToken = req => /(?:^|;\s*)tf=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
async function who(req) {
  const t = sessionToken(req);
  return t ? (await q('select name from sessions where hash=$1 and expires > now()', [sha(t)]))[0]?.name : null;
}
async function body(req, max = 3e5) {
  if (req.body && typeof req.body === 'object') return req.body;
  let t = ''; for await (const c of req) { t += c; if (t.length > max) fail(413, 'That is too long.'); }
  try { return JSON.parse(t || '{}') || {}; } catch { fail(400, 'That did not come through properly.'); }
}
const one = async id => (await q('select id, data from recipes where id=$1', [id]))[0] || fail(404, 'That recipe is not in the book any more.');
const out = r => ({ ...r.data, id: r.id });
const patch = async (id, data) => out((await q("update recipes set data = data || $2::jsonb, rev = nextval('rev') where id=$1 returning id, data", [id, JSON.stringify(data)]))[0] || fail(404, 'That recipe is not in the book any more.'));
// Sends the "added a recipe" notification once per recipe.
async function announce(id, host) {
  const r = (await q("update recipes set data = data || '{\"told\":true}' where id=$1 and not data ? 'told' returning data", [id]))[0]?.data;
  const from = r?.addedBy || r?.by;
  if (r) await tell(from, from === r.by ? `${from} added ${r.title}` : `${from} added ${r.title}, cooked by ${r.by}`, '/#r-' + id, host);
}

// Everyone who can be named as a cook: people with a login, then those without one.
async function cooks() {
  const people = (await q('select name from people order by name desc')).map(p => p.name), extra = (await q("select val from kv where key='cooks'"))[0]?.val || [];
  return { people, extra: extra.filter(n => !people.some(p => p.toLowerCase() === n.toLowerCase())) };
}
const pickCook = async (want, fallback) => { const c = await cooks(); return [...c.people, ...c.extra].includes(want) ? want : fallback; };
const jpeg = v => { const b = Buffer.from(typeof v === 'string' ? v : '', 'base64'); return b.length > 100 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? b : fail(400, 'That file is not a photo this app can use.'); };
const eachPhoto = (id, sql, params) => q(`update recipes set data = jsonb_set(data,'{photos}',(select coalesce(jsonb_agg(${sql} order by n),'[]') from jsonb_array_elements(coalesce(data->'photos','[]')) with ordinality t(p,n) ${params.where || ''})), rev = nextval('rev') where id=$1 returning id, data`, [id, ...params.v]);

async function route(req, res, path, url) {
  const [a, id, sub] = path.split('/'), M = req.method, host = req.headers.host || '';
  const b = M === 'POST' || M === 'PATCH' ? await body(req, sub === 'photos' || a === 'snap' ? 4.3e6 : 3e5) : {};
  const ip = s(req.headers['x-forwarded-for'] || 'local', 100).split(',')[0];

  if (a === 'me') {
    const me = await who(req);
    if (me) return { state: 'ok', me, people: (await q('select name from people order by name')).map(p => p.name) };
    return { state: (await q('select 1 from people limit 1')).length ? 'login' : 'setup' };
  }
  if (a === 'setup' && M === 'POST') {
    if (!(await allow('door:' + ip, 10, 15))) fail(429, 'Too many tries. Wait 15 minutes.');
    if (sha(s(b.code, 100).trim()) !== SETUP_HASH) fail(403, 'That setup code is not right.');
    const name = goodName(b.name), pw = await hashPw(goodPw(b.password));
    const made = await q('insert into people select $1,$2 where not exists (select 1 from people) returning name', [name, pw]);
    if (!made.length) fail(409, 'The book is already set up. Sign in instead.');
    for (const { id, ...r } of JSON.parse(readFileSync(new URL('../lib/seed.json', import.meta.url), 'utf8')))
      await q('insert into recipes (id,data,created) values ($1,$2,$3) on conflict do nothing', [id, JSON.stringify({ ...r, told: true }), r.created]);
    return signIn(req, res, name);
  }
  if (a === 'login' && M === 'POST') {
    const name = s(b.name, 40).trim().toLowerCase();
    if (!(await allow('door:' + ip, 10, 15)) || !(await allow('login:' + name, 60, 15))) fail(429, 'Too many tries. Wait 15 minutes.');
    const p = (await q('select name, hash from people where lower(name)=$1', [name]))[0];
    if (!(await checkPw(s(b.password, 200), p?.hash))) fail(403, 'That name and password do not match.');
    return signIn(req, res, p.name);
  }
  if (a === 'join' && M === 'POST') {
    if (!(await allow('door:' + ip, 10, 15))) fail(429, 'Too many tries. Wait 15 minutes.');
    const pw = goodPw(b.password);
    const inv = (await q('delete from invites where hash=$1 and expires > now() returning name', [sha(b.token)]))[0] || fail(410, 'This invite has been used or has expired. Ask for a new one.');
    await q('insert into people values ($1,$2) on conflict (name) do update set hash = excluded.hash', [inv.name, await hashPw(pw)]);
    await q('delete from sessions where name=$1', [inv.name]);
    return signIn(req, res, inv.name);
  }

  const me = (await who(req)) || fail(401, 'Please sign in.');
  const ai = req.headers['x-vercel-oidc-token'];
  const budget = async () => { if (!(await allow('ai:' + me, 60, 60))) fail(429, 'That is a lot of cooking. Give Claude an hour off.'); };

  if (a === 'logout' && M === 'POST') { await q('delete from sessions where hash=$1', [sha(sessionToken(req))]); res.setHeader('Set-Cookie', cookie(req, '', 0)); return {}; }
  if (a === 'invite' && M === 'POST') {
    const want = goodName(b.name), name = (await q('select name from people where lower(name)=lower($1)', [want]))[0]?.name || want;
    if (name === me) fail(400, 'That is you. Type the other person’s name.');
    const t = token();
    await q('delete from invites where name=$1 or expires < now()', [name]);
    await q("insert into invites values ($1,$2,now() + interval '7 days')", [sha(t), name]);
    return { name, token: t };
  }
  if (a === 'push') {
    if (M === 'GET') return { key: (await keys()).publicKey };
    const ep = s(b.sub?.endpoint, 1000);
    if (b.off) { await q('delete from push where endpoint=$1', [ep]); return {}; }
    let h = ''; try { const u = new URL(ep); if (u.protocol === 'https:') h = u.hostname; } catch {}
    if (!/(^|\.)(googleapis\.com|mozilla\.com|push\.apple\.com|windows\.com)$/.test(h) || !b.sub.keys?.p256dh || !b.sub.keys?.auth) fail(400, 'This phone could not turn on notifications.');
    await q('insert into push values ($1,$2,$3) on conflict (endpoint) do update set name = excluded.name, sub = excluded.sub', [ep, me, JSON.stringify({ endpoint: ep, keys: { p256dh: s(b.sub.keys.p256dh, 200), auth: s(b.sub.keys.auth, 100) } })]);
    return {};
  }
  if (a === 'cooks' && M === 'POST') {
    const name = goodName(b.name), c = await cooks(), list = b.remove ? c.extra.filter(n => n !== name) : [...c.people, ...c.extra].some(n => n.toLowerCase() === name.toLowerCase()) ? c.extra : [...c.extra, name].slice(0, 12);
    await q("insert into kv values ('cooks',$1) on conflict (key) do update set val = excluded.val", [JSON.stringify(list)]);
    return cooks();
  }
  if (a === 'photos' && id) {
    if (M === 'GET') {
      const p = (await q(`select ${url.searchParams.has('t') ? 'thumb' : 'full_img'} img from photos where id=$1`, [id]))[0] || fail(404, 'That photo is gone.');
      res.setHeader('Content-Type', 'image/jpeg'); res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      return p.img;
    }
    const p = (await q('select recipe from photos where id=$1', [id]))[0] || fail(404, 'That photo is gone.');
    if (M === 'PATCH') { const [r] = await eachPhoto(p.recipe, "case when p->>'id'=$2 then p || $3::jsonb else p end", { v: [id, JSON.stringify({ caption: s(b.caption, 300).trim() })] }); return out(r); }
    if (M === 'DELETE') {
      const [r] = await eachPhoto(p.recipe, 'p', { where: "where p->>'id'<>$2", v: [id] });
      await q('delete from photos where id=$1', [id]);
      return out(r);
    }
  }
  if (a === 'change' && M === 'POST') { await budget(); return change(ai, clean(b.recipe || {}), s(b.want, 2000)); }
  if (a === 'find' && M === 'POST') {
    const words = s(b.q, 120).trim().replace(/\s+/g, ' '); if (words.length < 2) fail(400, 'Type what you feel like cooking.');
    const key = 'find:' + words.toLowerCase();
    await q("delete from kv where key like 'find:%' and (val->>'at')::bigint < $1", [Date.now() - 7 * 864e5]);
    const kept = (await q('select val from kv where key=$1', [key]))[0]; if (kept) return { results: kept.val.results };
    if (!(await allow('find:' + me, 30, 60))) fail(429, 'That is a lot of searching. Try again in an hour.');
    const seen = new Set(), links = [];
    for (const l of await searchWeb(ai, words)) {
      const u = new URL(l.url), id = u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/$/, '');
      if (seen.has(id) || /(^|\.)(youtube|pinterest|instagram|facebook|tiktok|reddit|amazon|x|twitter)\.[a-z.]+$/.test(u.hostname)) continue;
      seen.add(id); links.push(l);
    }
    const results = await Promise.all(links.slice(0, 14).map(async l => { try { const f = await peek(l.url); return { ...l, ...f, title: f?.title || l.title, readable: !!f }; } catch { return { ...l, readable: false }; } }));
    if (results.length) await q('insert into kv values ($1,$2) on conflict (key) do update set val = excluded.val', [key, JSON.stringify({ at: Date.now(), results })]);
    return { results };
  }
  if (a === 'import' && M === 'POST') {
    let text = s(b.text, 60000).trim(); const web = !text;
    if (web) { try { text = await readSite(s(b.url, 2000)); } catch (e) { console.error('import', e.message); } }
    if (!text) return { notfound: true };
    try { await budget(); return (await convert(ai, text)) || { notfound: true }; } catch (e) { if (e.status === 429) throw e; return { rough: text }; }
  }
  if (a === 'snap' && M === 'POST') {
    const photos = (Array.isArray(b.photos) ? b.photos : []).slice(0, 4).map(p => jpeg(p).toString('base64'));
    if (!photos.length) fail(400, 'Add a photo of the recipe first.');
    await budget();
    return (await readPhotos(ai, photos)) || { notfound: true };
  }
  if (a === 'recipes' && !id) {
    if (M === 'GET') {
      const [r] = await q('select coalesce(max(rev),0) m, count(*) n from recipes'), rev = r.m + '-' + r.n;
      const c = await cooks();
      if (url.searchParams.get('rev') === rev) return { rev, cooks: c };
      return { rev, cooks: c, recipes: (await q('select id, data from recipes order by created')).map(out) };
    }
    if (M === 'POST') {
      const raw = s(b.raw, 60000).trim(), now = Date.now(), f = clean(b), words = raw.split(/\s+/);
      if (!raw && !f.title) fail(400, 'Give it a name first.');
      const src = s(b.source, 2000), nid = /^[a-z0-9]{8,24}$/.test(b.id) ? b.id : now.toString(36) + randomBytes(3).toString('hex');
      const data = raw ? { title: words.slice(0, 6).join(' ').slice(0, 60) + (words.length > 6 ? '…' : ''), raw, status: 'raw' } : { ...f, missing: [], source: /^https?:\/\/\S+$/i.test(src) ? src : '', status: 'done' };
      await q('insert into recipes (id,data,created) values ($1,$2,$3) on conflict do nothing', [nid, JSON.stringify({ ...data, by: await pickCook(b.by, me), addedBy: me, created: now, notes: [], photos: [] }), now]);
      if (!raw) await announce(nid, host);
      return out(await one(nid));
    }
  }
  if (a === 'recipes' && id) {
    if (sub === 'write' && M === 'POST') {
      const r = await one(id); if (r.data.status !== 'raw') return out(r);
      await budget();
      try {
        const f = await writeUp(ai, r.data.raw, r.data.by);
        // Only if nobody edited it by hand while Claude was writing.
        await q("update recipes set data = data || $2::jsonb, rev = nextval('rev') where id=$1 and data->>'status'='raw'", [id, JSON.stringify({ ...f, status: 'done' })]);
      } finally { await announce(id, host); }
      return out(await one(id));
    }
    if (sub === 'notes' && M === 'POST') {
      const text = s(b.text, 4000).trim() || fail(400, 'Say or type the tweak first.');
      const [r] = await q("update recipes set data = jsonb_set(data,'{notes}',coalesce(data->'notes','[]') || $2::jsonb), rev = nextval('rev') where id=$1 returning id, data", [id, JSON.stringify([{ text, by: me, at: Date.now() }])]);
      return out(r || fail(404, 'That recipe is not in the book any more.'));
    }
    if (sub === 'photos' && M === 'POST') {
      await one(id);
      const full = jpeg(b.full), thumb = jpeg(b.thumb), pid = token().replace(/[^a-z0-9]/gi, '').slice(0, 20);
      // The free database holds about 500 MB. Stop early with a clear message.
      if (+(await q('select pg_database_size(current_database()) n'))[0].n > 440e6) fail(507, 'The photo album is full. Delete some photos, or ask Claude about a bigger plan.');
      await q('insert into photos (id,recipe,full_img,thumb) values ($1,$2,$3,$4)', [pid, id, full, thumb]);
      const [r] = await q("update recipes set data = jsonb_set(data,'{photos}',coalesce(data->'photos','[]') || $2::jsonb), rev = nextval('rev') where id=$1 returning id, data", [id, JSON.stringify([{ id: pid, kind: b.kind === 'us' ? 'us' : 'dish', caption: '', by: me, at: Date.now() }])]);
      return out(r);
    }
    if (sub === 'cover' && M === 'POST') { const r = await one(id); return patch(id, { cover: (r.data.photos || []).find(p => p.id === b.photo)?.id || fail(404, 'That photo is gone.') }); }
    if (M === 'PATCH') { const f = clean(b); if (!f.title) fail(400, 'Give it a name first.'); const by = b.by ? await pickCook(b.by, null) : null; return patch(id, { ...f, ...(by ? { by } : {}), missing: [], ...(f.steps.length || f.ingredients.length ? { status: 'done' } : {}) }); }
    if (M === 'DELETE') { await q('delete from recipes where id=$1', [id]); await q('delete from photos where recipe=$1', [id]); return {}; }
  }
  fail(404, 'Not found.');
}

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const path = (url.searchParams.get('p') ?? url.pathname.replace(/^\/api\/?/, '')).replace(/^\/|\/$/g, '');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    // Changes are only accepted from the app's own pages.
    if (req.method !== 'GET') {
      let from = ''; try { from = new URL(req.headers.origin).host; } catch {}
      if (from !== req.headers.host) fail(403, 'Open the cookbook itself to do that.');
    }
    const r = await route(req, res, path, url);
    res.statusCode = 200; res.end(Buffer.isBuffer(r) ? r : JSON.stringify(r));
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (!e.show) console.error(path, e.message);
    res.statusCode = e.status || 500; res.end(JSON.stringify({ error: e.show ? e.message : 'That did not work. Try again in a moment.' }));
  }
}
