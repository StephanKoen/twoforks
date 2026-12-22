// Reads a recipe page. Only public web addresses are allowed, at every redirect.
import dns from 'node:dns/promises';
import net from 'node:net';

const blocked = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) blocked.addSubnet(a, n);
export const isPublic = ip => {
  const v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1] || ip;
  return net.isIPv4(v4) ? !blocked.check(v4) : /^[23]/.test(ip); // public IPv6 is 2000::/3
};
async function check(u) {
  if (!/^https?:$/.test(u.protocol) || u.username || (u.port && !['80', '443'].includes(u.port))) throw new Error('address not allowed');
  const ips = await dns.lookup(u.hostname.replace(/^\[|\]$/g, ''), { all: true });
  if (!ips.length || !ips.every(i => isPublic(i.address))) throw new Error('address not allowed');
}
async function load(url, ms = 12000) {
  let u = new URL(url);
  for (let hop = 0; hop < 5; hop++) {
    await check(u);
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TwoForksCookbook/1.0)', Accept: 'text/html' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u); continue; }
    if (!r.ok || !/html/i.test(r.headers.get('content-type') || '')) throw new Error('page ' + r.status);
    const parts = []; let size = 0;
    for await (const c of r.body) { parts.push(c); size += c.length; if (size > 3e6) break; }
    return Buffer.concat(parts).toString('utf8');
  }
  throw new Error('too many redirects');
}
const plain = h => String(h ?? '').replace(/<[^>]*>/g, ' ')
  .replace(/&#(x?)([0-9a-f]+);/gi, (m, x, n) => { const c = parseInt(n, x ? 16 : 10); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ' '; })
  .replace(/&(amp|lt|gt|quot|nbsp|deg|frac12|frac14|frac34);/g, (m, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', deg: '°', frac12: '½', frac14: '¼', frac34: '¾' }[k]))
  .replace(/[ \t\r\f]+/g, ' ').trim();
const findRecipe = (x, d = 0) => {
  if (!x || typeof x !== 'object' || d > 6) return null;
  if (!Array.isArray(x) && [].concat(x['@type'] || []).includes('Recipe')) return x;
  for (const v of Object.values(x)) { const r = findRecipe(v, d + 1); if (r) return r; }
  return null;
};
const steps = x => [].concat(x ?? []).flatMap(i => (typeof i === 'string' ? plain(i.replace(/<\/(p|li)>|<br\s*\/?>/gi, '\n')).split('\n') : i?.itemListElement ? steps(i.itemListElement) : [plain(i?.text || i?.name)])).map(t => t.trim()).filter(Boolean);

const eachRecipe = function* (html) {
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { let r; try { r = findRecipe(JSON.parse(m[1])); } catch { continue; } if (r) yield r; }
};
const minutes = t => { const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/i.exec(String(t || '')); return m ? (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };
// The website's own star rating, as it publishes it for search engines. Null when it has none.
export function facts(html) {
  for (const r of eachRecipe(html)) {
    const g = [].concat(r.aggregateRating ?? [])[0] || {}, n = v => parseFloat(String(v ?? '').replace(/,/g, ''));
    const best = n(g.bestRating) || 5, stars = (n(g.ratingValue) / best) * 5, count = Math.round(n(g.ratingCount) || n(g.reviewCount) || 0);
    return { title: plain(r.name).slice(0, 160), minutes: minutes(r.totalTime) || minutes(r.prepTime) + minutes(r.cookTime), makes: plain([].concat(r.recipeYield ?? '').at(-1)).slice(0, 40), ...(stars > 0 && stars <= 5 && count > 0 ? { stars: Math.round(stars * 10) / 10, count } : {}) };
  }
  return null;
}
export const peek = async url => facts(await load(url, 7000));

export function extract(html) {
  for (const r of eachRecipe(html)) {
    const ing = [].concat(r?.recipeIngredient ?? []).map(plain).filter(Boolean);
    if (r && ing.length) return [plain(r.name), 'Makes: ' + plain([].concat(r.recipeYield ?? '').join(', ')), 'Ingredients', ...ing, 'Method', ...steps(r.recipeInstructions).map((t, i) => `${i + 1}. ${t}`)].join('\n').slice(0, 40000);
  }
  const t = plain(html.replace(/<(script|style|noscript|svg|nav|footer|header)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<\/(p|li|h\d|div|tr)>|<br\s*\/?>/gi, '\n')).replace(/\s*\n\s*/g, '\n');
  return t.length > 300 ? t.slice(0, 40000) : '';
}
export const readSite = async url => extract(await load(url));
