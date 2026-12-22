// Phone notifications. The signing keys are made once and kept in the database.
import webpush from 'web-push';
import { q } from './db.js';

export async function keys() {
  await q("insert into kv (key,val) select 'vapid',$1::jsonb where not exists (select 1 from kv where key='vapid') on conflict do nothing", [JSON.stringify(webpush.generateVAPIDKeys())]);
  return (await q("select val from kv where key='vapid'"))[0].val;
}
// from: the signed-in person who made the change; they are not told about their own.
export async function tell(from, body, url, host) {
  try {
    const subs = await q('select endpoint, sub from push where name<>$1', [from]);
    if (!subs.length) return;
    const k = await keys();
    await Promise.all(subs.map(({ endpoint, sub }) => webpush.sendNotification(sub, JSON.stringify({ title: 'Two Forks, One Plate', body, url }), { TTL: 86400, timeout: 8000, vapidDetails: { subject: 'https://' + host, publicKey: k.publicKey, privateKey: k.privateKey } })
      .catch(e => ([404, 410].includes(e.statusCode) ? q('delete from push where endpoint=$1', [endpoint]) : console.error('push', e.statusCode || e.message)))));
  } catch (e) { console.error('push', e.message); }
}
