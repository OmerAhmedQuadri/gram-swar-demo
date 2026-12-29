// Plays the part of the phone provider: sends what Sarvam sends and answers what the app asks it. Run with: pnpm test:phone
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const APP = 3125, SARVAM = 3126, SECRET = 'phone-secret';
const dialled = [];
let refuse = false;
const wav = Buffer.from('RIFF0000WAVEfmt test');
const sarvam = http.createServer(async (q, r) => {
  assert.equal(q.headers['x-api-key'], 'test-key');
  if (q.url === '/analytics/v1/org/space/agent-1/recordings/20261229/ab-10:57:00') return r.setHeader('content-type', 'audio/wav').end(wav);
  if (q.url.includes('/recordings/')) return r.writeHead(404).end();
  let body = ''; for await (const c of q) body += c;
  assert.equal(q.url, '/outbounds/v1/orgs/org/workspaces/space/outbounds');
  if (refuse) return r.writeHead(422).end('{"detail":"no"}');
  dialled.push(JSON.parse(body));
  r.setHeader('content-type', 'application/json').end('{"attempt_id":"a1"}');
}).listen(SARVAM);

const app = spawn('pnpm', ['exec', 'next', 'start', '-p', APP], { detached: true, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, DATABASE_URL: '', GRAM_DATA_DIR: mkdtempSync(join(tmpdir(), 'gram-phone-')), DEMO_PASSCODE: 'let-me-in', BOT_SECRET: SECRET, PUBLIC_URL: 'https://example.org/', SARVAM_BASE_URL: `http://localhost:${SARVAM}`, SARVAM_API_KEY: 'test-key', SARVAM_ORG_ID: 'org', SARVAM_WORKSPACE_ID: 'space', SARVAM_CALLBACK_APP_ID: 'agent-2', SARVAM_CALLBACK_APP_VERSION: '3', SARVAM_CONNECTION_ID: 'line', SARVAM_PHONE_NUMBER: '+917965865315' } });
const base = `http://localhost:${APP}/api/`;
for (let i = 0; i < 60; i++) { if (await fetch(base).then(() => 1, () => 0)) break; await new Promise((r) => setTimeout(r, 500)); }
const send = async (path, body, headers) => { const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) }); return { code: r.status, ...(await r.json()) }; };
const step = (t) => console.log('ok  ', t);

try {
  const login = await fetch(`${base}login`, { method: 'POST', body: '{"passcode":"let-me-in"}' });
  const desk = { cookie: login.headers.get('set-cookie').split(';')[0] };
  const key = { 'x-bot-secret': SECRET };
  const id = '20261229/ab-10:57:00', from = '09000000001';
  const tool = (name, more = {}, call = id) => send('bot', { tool: name, phone_call_id: call, caller_number: from, ...more }, key);
  const light = { category: 'streetlight', priority: 'medium', description: 'స్కూల్ దగ్గర లైట్ వెలగడం లేదు', description_en: 'Streetlight near the school is off', landmark: 'near the school', ward: 'ward 5', since: '3 days', caller_name: 'Ramaiah' };

  assert.equal((await send('bot', { tool: 'review_complaint' })).code, 401);
  assert.equal((await tool('review_complaint', { ...light, ward: '99' })).status, 'error');
  const read = await tool('review_complaint', light);
  assert.equal(read.status, 'read_back'); assert.equal(read.details.ward, 5);
  assert.equal((await tool('review_complaint', { ...light, ward: 'not known' })).details.ward, null);
  await tool('review_complaint', light);
  const made = await tool('register_complaint', { different_problem: 'false' });
  assert.match(read.reply, /^status: read_back; .*landmark: near the school/); assert.ok(made.reply.includes(`number_to_say: ${made.number_to_say}`));
  assert.match((await send('bot', { tool: 'review_complaint', ...light }, key)).reply, /test without a real call/);
  const second = await tool('review_complaint', { ...light, caller_name: 'Lakshmi' }, 'other'); assert.ok(second.status === 'possible_duplicate' && second.reply.includes(`(1) number: ${made.number}`), second.reply); await tool('end_call', { reason: 'spam' }, 'other');
  assert.match(made.number, /-00001$/); assert.match(made.number_to_say, /^జి ఎస్, రెండు సున్నా .*సున్నా సున్నా సున్నా సున్నా ఒకటి$/);
  step(`complaint by phone: ${made.number}`);

  const ended = { app_id: 'agent-1', app_version: 1, deployment_id: 'd', interaction_id: id, user_phone_number: from, agent_phone_number: '+917965865315', duration: 62.5, interaction_transcript: [{ role: 'agent', en_text: 'Hello', indic_text: 'నమస్కారం' }, { role: 'user', en_text: 'The light is off' }] };
  assert.equal((await send('bot/call-ended', ended)).code, 401);
  assert.equal((await send('bot/call-ended', ended, key)).code, 200);
  assert.equal((await send('bot/call-ended', ended, key)).code, 200, 'a repeated report is harmless');
  let { tickets } = await send('tickets', null, desk);
  const n = tickets.find((t) => t.number === made.number).id;
  let t = await send(`tickets/${n}`, null, desk);
  assert.deepEqual(t.calls.map((c) => [c.caller_number, c.recorded, c.transcript.map((l) => l.who + ':' + l.text)]), [[from, true, ['bot:నమస్కారం', 'caller:The light is off']]]);
  const audio = await fetch(`${base}calls/${t.calls[0].id}/recording`, { headers: desk });
  assert.equal(audio.headers.get('content-type'), 'audio/wav'); assert.deepEqual(Buffer.from(await audio.arrayBuffer()), wav);
  assert.equal((await fetch(`${base}calls/${t.calls[0].id}/recording`)).status, 401);
  step('words and recording reach the dashboard');

  await send('bot/call-ended', { ...ended, interaction_id: '20261229/cut', interaction_transcript: null }, key);
  assert.equal((await send('calls/to_call_back', null, desk)).calls.length, 1); step('a call that was cut is kept, to call back');
  await tool('end_call', { reason: 'spam', note: 'Loan advertisement' }, '20261229/ad');
  assert.equal((await send('calls/spam', null, desk)).calls.length, 2); step('spam by phone');

  const photo = 'data:image/png;base64,AAAA';
  await send(`tickets/${n}/assign`, { assignee: 'Electrician' }, desk);
  assert.equal((await send(`tickets/${n}/resolve`, { photo }, desk)).code, 200);
  assert.equal(dialled.length, 1);
  const { app_config: a, user_config: u, webhook_config: w } = dialled[0];
  assert.equal(u.user_phone_number, '+919000000001'); assert.equal(a.app_version, 3); assert.equal(w.url, 'https://example.org/api/bot/call-ended');
  assert.ok(a.app_overrides.initial_bot_message.includes(light.description) && !a.app_overrides.initial_bot_message.includes('{'));
  assert.equal((await send(`tickets/${n}`, null, desk)).calling, true);
  assert.equal((await send('callback', null, desk)).ticket, null, 'the web phone does not ring as well');
  step("marking it fixed rings the villager's own number");

  assert.equal((await send('bot/call-ended', { status: 'no_answer', interaction_id: null, webhook_config: { metadata: { ...w.metadata, key: 'wrong' } } })).code, 401);
  assert.equal((await send('bot/call-ended', { status: 'no_answer', interaction_id: null, interaction_transcript: null, webhook_config: w })).code, 200);
  assert.equal((await send(`tickets/${n}`, null, desk)).calling, false); step('no answer: the dashboard can call again');
  refuse = true; assert.equal((await send(`tickets/${n}/callback`, {}, desk)).code, 400); refuse = false;
  assert.equal((await send(`tickets/${n}/callback`, {}, desk)).code, 200);
  const again = dialled.at(-1);
  const said = await send('bot', { tool: 'record_feedback', call: again.app_config.agent_variables.call_id, result: 'no', comment: 'Still dark' }, key);
  assert.equal(said.status, 'reopened');
  await send('bot/call-ended', { app_id: 'agent-2', interaction_id: '20261229/back', interaction_transcript: [{ role: 'user', en_text: 'No' }], webhook_config: again.webhook_config });
  t = await send(`tickets/${n}`, null, desk);
  assert.equal(t.status, 'reopened'); assert.ok(t.calls.at(-1).recorded && t.calls.at(-1).kind === 'callback'); step('the answer opens the complaint again');

  for (const kind of ['complaint', 'callback']) { const s = await send(`bot/setup?kind=${kind}`, null, key); assert.ok(!/end_call|undefined|null/.test(s.instructions), kind); }
  step('all phone checks passed');
} finally { try { process.kill(-app.pid); } catch {} sarvam.close(); }
process.exit();
