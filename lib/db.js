// Postgres. DATABASE_URL is set by the Neon integration in Vercel.
import pg from 'pg';

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 10000 }) : null;
pool?.on('error', e => console.error('db pool', e.message));

const SCHEMA = `
create table if not exists kv (key text primary key, val jsonb not null);
create table if not exists people (name text primary key, hash text not null);
create table if not exists invites (hash text primary key, name text not null, expires timestamptz not null);
create table if not exists sessions (hash text primary key, name text not null, expires timestamptz not null);
create sequence if not exists rev;
create table if not exists recipes (id text primary key, data jsonb not null, created bigint not null, rev bigint not null default nextval('rev'));
create table if not exists push (endpoint text primary key, name text not null, sub jsonb not null);
create table if not exists tries (kind text not null, at timestamptz not null default now());
create table if not exists photos (id text primary key, recipe text not null, full_img bytea not null, thumb bytea not null, created timestamptz not null default now());
create index if not exists photos_recipe on photos (recipe);
insert into kv values ('cooks','["Jack"]') on conflict do nothing;
update recipes set data = data || '{"tags":["pizza","new york","dough","bread","dinner","baking"]}', rev = nextval('rev') where id='fourteen-incher' and not data ? 'tags';
update recipes set data = data || '{"tags":["focaccia","bread","italian","rosemary","baking","side"]}', rev = nextval('rev') where id='stephans-focaccia' and not data ? 'tags';
create index if not exists tries_kind on tries (kind, at);`;

let ready;
async function init() {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('select pg_advisory_xact_lock(4114)'); // two cold starts must not create tables at once
    await c.query(SCHEMA);
    await c.query('commit');
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
}
export async function q(sql, params = []) {
  if (!pool) throw Object.assign(new Error('The database is not connected yet.'), { status: 503, show: true });
  ready ||= init().catch(e => { ready = null; throw e; });
  await ready;
  return (await pool.query(sql, params)).rows;
}
// True if this kind of action has happened fewer than max times in the window; records the attempt.
export async function allow(kind, max, minutes) {
  await q("delete from tries where at < now() - interval '1 day'");
  const [r] = await q('select count(*)::int n from tries where kind=$1 and at > now() - make_interval(mins => $2)', [kind, minutes]);
  if (r.n >= max) return false;
  await q('insert into tries (kind) values ($1)', [kind]);
  return true;
}
