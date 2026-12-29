// One set of SQL for both places the data can live:
// a folder on this computer (default) or Supabase/Postgres (DATABASE_URL).
import { config } from '../gram.config.js';

const SCHEMA = `
create table if not exists tickets (
  id serial primary key, number text unique not null, category text not null, priority text not null,
  ward int, landmark text not null default '', since text not null default '',
  description text not null default '', description_en text not null default '',
  caller_name text not null default '', status text not null default 'registered',
  assignee text, photo text, callback_at timestamptz, is_sample boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists calls (
  id uuid primary key default gen_random_uuid(), external_id text unique, kind text not null, channel text not null,
  ticket_id int references tickets(id) on delete cascade, draft text, done boolean not null default false,
  transcript text not null default '[]', started_at timestamptz not null default now(), ended_at timestamptz);
create table if not exists affected (
  id serial primary key, ticket_id int not null references tickets(id) on delete cascade,
  call_id uuid unique, name text not null default '', created_at timestamptz not null default now());
create table if not exists history (
  id serial primary key, ticket_id int not null references tickets(id) on delete cascade,
  status text not null, actor text not null, note text not null default '', created_at timestamptz not null default now());
create table if not exists counters (year int primary key, n int not null);
alter table calls add column if not exists caller_number text not null default '', add column if not exists spam boolean not null default false,
  add column if not exists spam_by text not null default '', add column if not exists spam_note text not null default '',
  add column if not exists app_id text, add column if not exists called_back_at timestamptz, add column if not exists called_back_note text not null default '';
create table if not exists recordings (
  call_id uuid primary key references calls(id) on delete cascade, type text not null, audio bytea not null);
${['tickets', 'calls', 'affected', 'history', 'counters', 'recordings'].map((t) => `alter table ${t} enable row level security;`).join('\n')}
`; // Row level security keeps Supabase's public API away from these tables. This app connects as their owner.

async function connect() {
  let query, transaction;
  if (process.env.DATABASE_URL) {
    const { default: postgres } = await import('postgres');
    const onThisComputer = ['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname);
    const sql = postgres(process.env.DATABASE_URL, { ssl: onThisComputer ? false : 'require', prepare: false, max: 3, onnotice() {} });
    const wrap = (s) => async (text, params = []) => [...(await s.unsafe(text, params))];
    query = wrap(sql);
    transaction = (fn) => sql.begin((s) => fn(wrap(s)));
    await sql.unsafe(SCHEMA);
  } else {
    if (process.env.VERCEL) throw new Error('Set DATABASE_URL. The local data folder does not work on this host.');
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = process.env.GRAM_DATA_DIR ?? './.data';
    const db = await PGlite.create(dir);
    const wrap = (d) => async (text, params = []) => (await d.query(text, params)).rows;
    query = wrap(db);
    transaction = (fn) => db.transaction((t) => fn(wrap(t)));
    await db.exec(SCHEMA);
  }
  await seed(transaction);
  return { query, transaction };
}

// Reused between requests, and between reloads in development.
function db() {
  globalThis.gramDb ??= connect().catch((e) => {
    globalThis.gramDb = undefined;
    throw e;
  });
  return globalThis.gramDb;
}
export const query = async (text, params) => (await db()).query(text, params);
export const transaction = async (fn) => (await db()).transaction(fn);

// Made-up older complaints, so the charts are not empty. Always marked as samples.
async function seed(run) {
  await run(async (q) => {
    await q('lock table tickets in exclusive mode');
    const [{ n }] = await q('select count(*)::int as n from tickets where is_sample');
    if (n) return;
    const S = [
      ['water', 2, 'closed', 'medium', 'Hand pump near the temple is broken'], ['garbage', 4, 'closed', 'low', 'Garbage not collected this week'],
      ['streetlight', 7, 'closed', 'medium', 'Streetlight flickering at the bus stop'], ['road', 1, 'assigned', 'medium', 'Large pothole on the main road'],
      ['sanitation', 4, 'closed', 'high', 'Drain overflowing beside the market'], ['water', 2, 'assigned', 'high', 'Muddy water from the public tap'],
      ['garbage', 8, 'registered', 'low', 'Garbage heap behind the anganwadi'], ['streetlight', 3, 'closed', 'medium', 'Two streetlights not working'],
      ['health', 6, 'closed', 'high', 'Mosquito breeding in stagnant water'], ['water', 9, 'closed', 'medium', 'No water supply for two days'],
      ['road', 4, 'closed', 'medium', 'Road damaged after the rain'], ['garbage', 2, 'closed', 'low', 'Dustbin missing near the park'],
      ['sanitation', 1, 'registered', 'medium', 'Blocked drain in front of houses'], ['other', 10, 'closed', 'low', 'Community hall gate is broken'],
    ];
    for (const [i, [category, ward, status, priority, text]] of S.entries()) {
      const [t] = await q(
        `insert into tickets (number, category, ward, status, priority, description_en, assignee, is_sample, created_at, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,true, now() - make_interval(days => $8::int), now() - make_interval(days => $8::int)) returning id, created_at`,
        [`SAMPLE-${String(i + 1).padStart(2, '0')}`, category, ward, status, priority, text, status === 'registered' ? null : config.officials[i % config.officials.length], S.length - i + 1]);
      await q(`insert into history (ticket_id, status, actor, note, created_at) select id, status, 'Sample data', 'Made-up complaint for the charts', created_at from tickets where id = $1`, [t.id]);
    }
  });
}

async function setStatus(q, id, status, actor, note = '') {
  await q('update tickets set status = $2, updated_at = now() where id = $1', [id, status]);
  await q('insert into history (ticket_id, status, actor, note) values ($1,$2,$3,$4)', [id, status, actor, note]);
}

export class UserError extends Error {}

/* ---------- used by the bot ---------- */

export const createCall = async ({ kind, channel, ticketId = null, externalId = null, callerNumber = '' }) =>
  (await query('insert into calls (kind, channel, ticket_id, external_id, caller_number) values ($1,$2,$3,$4,$5) returning *', [kind, channel, ticketId, externalId, callerNumber]))[0];

export async function getCall({ id, externalId }) {
  const [c] = id ? await query('select * from calls where id = $1::uuid', [id]) : await query('select * from calls where external_id = $1', [externalId]);
  return c;
}

export const saveDraft = (id, draft) => query('update calls set draft = $2 where id = $1::uuid', [id, JSON.stringify(draft)]);

export const endCall = (id, transcript) =>
  query('update calls set transcript = $2, ended_at = now() where id = $1::uuid and ended_at is null', [id, JSON.stringify(transcript)]);

// A phone call. The provider keeps the recording, so only where to find it is saved.
export const endPhoneCall = (id, { transcript, externalId, appId }) =>
  query(`update calls set transcript = $2, ended_at = now(), app_id = $3, external_id = coalesce(external_id, $4) where id = $1::uuid and ended_at is null`,
    [id, JSON.stringify(transcript), appId || null, externalId || null]);

// The number that first reported this complaint, if it came by phone.
export const villagerPhone = async (ticketId) =>
  (await query(`select caller_number from calls where ticket_id = $1 and kind = 'complaint' and channel = 'phone' and caller_number <> '' order by started_at limit 1`, [ticketId]))[0]?.caller_number;

// Kept once per call. The audio is only ever sent to people who have signed in.
export const saveRecording = (id, type, audio) =>
  query('insert into recordings (call_id, type, audio) select id, $2::text, $3::bytea from calls where id = $1::uuid on conflict do nothing', [id, type, audio]);

export async function getRecording(id) {
  const [r] = await query('select type, audio from recordings where call_id = $1::uuid', [id]);
  if (!r) throw new UserError('No recording was saved for this call.');
  return r;
}

const LIKELY_SAME = `select id, number, category, ward, landmark, description_en, description from tickets
  where not is_sample and status <> 'closed' and category = $1 and (ward = $2::int or ward is null or $2::int is null)
  order by created_at desc limit 3`;
export const findSimilar = (d) => query(LIKELY_SAME, [d.category, d.ward]);

export const registerTicket = (callId, d, by = 'Voice bot') =>
  transaction(async (q) => {
    const [call] = await q('select * from calls where id = $1::uuid for update', [callId]);
    if (call.ticket_id) return (await q('select * from tickets where id = $1', [call.ticket_id]))[0];
    const year = Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: config.timeZone }).format(new Date()));
    const [{ n }] = await q('insert into counters (year, n) values ($1, 1) on conflict (year) do update set n = counters.n + 1 returning n', [year]);
    const [t] = await q(
      `insert into tickets (number, category, priority, ward, landmark, since, description, description_en, caller_name)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
      [`${config.ticketPrefix}-${year}-${String(n).padStart(5, '0')}`, d.category, d.priority, d.ward, d.landmark, d.since, d.description, d.description_en, d.caller_name]);
    await q('insert into history (ticket_id, status, actor, note) values ($1,$2,$3,$4)', [t.id, 'registered', by, `Complaint by ${d.caller_name || 'a caller'}`]);
    await q('insert into affected (ticket_id, call_id, name) values ($1,$2::uuid,$3)', [t.id, callId, d.caller_name]);
    await q('update calls set ticket_id = $2, done = true, spam = false where id = $1::uuid', [callId, t.id]);
    return t;
  });

export const joinTicket = (callId, number, name, by = 'Voice bot') =>
  transaction(async (q) => {
    const [call] = await q('select * from calls where id = $1::uuid for update', [callId]);
    const [t] = await q(`select * from tickets where number = $1 and not is_sample and status <> 'closed'`, [number]);
    if (!t) throw new UserError('No open complaint has that number.');
    if (call.ticket_id) return t;
    await q('insert into affected (ticket_id, call_id, name) values ($1,$2::uuid,$3)', [t.id, callId, name]);
    await q('insert into history (ticket_id, status, actor, note) values ($1,$2,$3,$4)', [t.id, t.status, by, `${name || 'Another caller'} reported the same problem`]);
    await q('update tickets set updated_at = now() where id = $1', [t.id]);
    await q('update calls set ticket_id = $2, done = true, spam = false where id = $1::uuid', [callId, t.id]);
    return t;
  });

export const recordFeedback = (callId, result, comment) =>
  transaction(async (q) => {
    const [call] = await q('select * from calls where id = $1::uuid for update', [callId]);
    const [t] = await q('select * from tickets where id = $1 for update', [call.ticket_id]);
    if (call.done) return t;
    if (t.status !== 'resolved') throw new UserError('This complaint is not waiting for confirmation.');
    const status = result === 'yes' ? 'closed' : 'reopened';
    const said = { yes: 'Villager confirmed it is fixed', partly: 'Villager said it is only partly fixed', no: 'Villager said it is not fixed' }[result];
    await setStatus(q, t.id, status, 'Voice bot', comment ? `${said}: ${comment}` : said);
    await q('update calls set done = true where id = $1::uuid', [callId]);
    return { ...t, status };
  });

/* ---------- used by the dashboard ---------- */

const LIST = `select t.id, t.number, t.category, t.priority, t.ward, t.landmark, t.since, t.description, t.description_en, t.caller_name,
  t.status, t.assignee, t.is_sample, t.created_at, t.updated_at, t.callback_at,
  greatest(1, (select count(*)::int from affected a where a.ticket_id = t.id)) as affected,
  (select count(c.ended_at) + count(r.call_id) from calls c left join recordings r on r.call_id = c.id where c.ticket_id = t.id)::int as call_updates,
  (t.callback_at is not null or exists (select 1 from calls c where c.ticket_id = t.id and c.kind = 'callback' and c.channel = 'phone' and c.ended_at is null and c.started_at > now() - interval '3 minutes')) as calling
  from tickets t`;

export const listTickets = () => query(`${LIST} order by t.is_sample, t.created_at desc`);

// Where a call stands. A call without a complaint waits for a person to call back, unless it is spam.
const STATE = `case when c.ticket_id is not null then 'complaint' when c.spam then 'spam' when c.called_back_at is not null then 'called_back'
  when c.ended_at is null and c.started_at > now() - interval '${config.call.maxMinutes + 2} minutes' then 'on_call' else 'to_call_back' end`;
const CALLS = `select c.id, c.kind, c.channel, c.transcript, c.started_at, c.ended_at, c.draft, c.caller_number, c.spam_by, c.spam_note,
  c.called_back_at, c.called_back_note, ${STATE} as state, t.number,
  (c.app_id is not null or exists (select 1 from recordings r where r.call_id = c.id)) as recorded from calls c left join tickets t on t.id = c.ticket_id`;
const readable = (calls) => calls.map((c) => ({ ...c, transcript: JSON.parse(c.transcript), draft: c.draft && JSON.parse(c.draft) }));

// Every recent call, including the ones that ended without a complaint.
export const listCalls = async (state = 'all') =>
  readable(await query(`${CALLS} where $1::text = 'all' or ${STATE} = $1::text order by c.started_at desc limit 50`, [state]));
export const countToCallBack = async () => (await query(`select count(*)::int as n from calls c where ${STATE} = 'to_call_back'`))[0].n;

const changeCall = async (id, set, values) => {
  const [c] = await query(`update calls set ${set} where id = $1::uuid and ticket_id is null returning id`, [id, ...values]);
  if (!c) throw new UserError('This call already has a complaint.');
};
export const markSpam = (id, spam, by, note = '') => changeCall(id, 'spam = $2, spam_by = $3, spam_note = $4', [spam, by, note]);
export function markCalledBack(id, note) {
  if (!note) throw new UserError('Write what the caller said.');
  return changeCall(id, 'called_back_at = now(), called_back_note = $2', [note]);
}

export async function getTicket(id) {
  const [t] = await query(`${LIST} where t.id = $1`, [id]);
  if (!t) throw new UserError('That complaint does not exist.');
  const [{ photo }] = await query('select photo from tickets where id = $1', [id]);
  const history = await query('select status, actor, note, created_at from history where ticket_id = $1 order by id', [id]);
  const people = await query('select name, created_at from affected where ticket_id = $1 order by id', [id]);
  const calls = await query(`${CALLS} where c.ticket_id = $1 and c.ended_at is not null order by c.started_at`, [id]);
  return { ...t, photo, history, people, calls: readable(calls) };
}

const change = (id, allowed, fn) =>
  transaction(async (q) => {
    const [t] = await q('select * from tickets where id = $1 for update', [id]);
    if (!t) throw new UserError('That complaint does not exist.');
    if (t.is_sample) throw new UserError('Sample complaints cannot be changed.');
    if (!allowed.includes(t.status)) throw new UserError(`This complaint is ${config.statuses[t.status].toLowerCase()}, so that is not possible now.`);
    await fn(q, t);
  });

export const assignTicket = (id, assignee) =>
  change(id, ['registered', 'assigned', 'reopened'], async (q) => {
    if (!config.officials.includes(assignee)) throw new UserError('Choose an official from the list.');
    await q('update tickets set assignee = $2 where id = $1', [id, assignee]);
    await setStatus(q, id, 'assigned', 'Panchayat Secretary', `Assigned to ${assignee}`);
  });

export const resolveTicket = (id, photo, note) =>
  change(id, ['assigned'], async (q, t) => {
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo ?? '') || photo.length > 2_000_000) throw new UserError('Add a photo of the finished work.');
    await q('update tickets set photo = $2, callback_at = now() + make_interval(secs => $3::int) where id = $1', [id, photo, config.call.callbackDelaySeconds]);
    await setStatus(q, id, 'resolved', t.assignee, note || 'Marked as fixed, with a photo');
  });

export const requestCallback = (id) => change(id, ['resolved'], (q) => q('update tickets set callback_at = now() where id = $1', [id]));

/* ---------- the villager's phone ---------- */

export const ringing = async () =>
  (await query(`select id, number from tickets where status = 'resolved' and callback_at <= now() order by callback_at limit 1`))[0] ?? null;

// Only one phone can answer.
export const takeCallback = async (id) =>
  (await query(`update tickets set callback_at = null where id = $1 and status = 'resolved' and callback_at is not null returning *`, [id]))[0];

// Clears the demo complaints, calls and recordings so the next take starts again at 00001. Samples stay.
export const resetDemo = () =>
  transaction(async (q) => {
    await q('delete from calls');
    await q('delete from tickets where not is_sample');
    await q('delete from counters');
  });
