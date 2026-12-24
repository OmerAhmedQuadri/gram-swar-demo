// Checks the ticket rules without any voice or browser. Run with: pnpm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'gram-'));
process.env.GRAM_DATA_DIR = dir;
const db = await import('../lib/db.js');
const { runTool, instructions, tools } = await import('../lib/bot.js');
after(() => { rmSync(dir, { recursive: true, force: true }); if (process.env.DATABASE_URL) setTimeout(() => process.exit(), 200).unref(); });

const photo = 'data:image/png;base64,AAAA';
const light = { category: 'streetlight', priority: 'medium', description: 'స్కూల్ దగ్గర లైట్ వెలగడం లేదు', description_en: 'Streetlight near the school is off', landmark: 'near the school', ward: 5, since: '3 days', caller_name: 'Ramaiah' };
const newCall = (kind = 'complaint', ticketId) => db.createCall({ kind, channel: 'web', ticketId });
const act = async (call, tool, args) => runTool(await db.getCall({ id: call.id }), tool, args);
await db.resetDemo();
const year = new Date().getFullYear();

test('the whole life of a complaint', async () => {
  const a = await newCall();
  assert.equal((await act(a, 'register_complaint')).status, 'error', 'cannot save before a review');
  assert.equal((await act(a, 'review_complaint', { ...light, ward: 99 })).status, 'error', 'ward must exist');
  assert.equal((await act(a, 'review_complaint', { ...light, caller_name: '' })).status, 'error', 'name is needed');
  assert.equal((await act(a, 'review_complaint', light)).status, 'read_back');
  const made = await act(a, 'register_complaint');
  assert.match(made.number, new RegExp(`^GS-${year}-00001$`));
  assert.deepEqual(await act(a, 'register_complaint'), made, 'saving twice gives the same ticket');

  const b = await newCall();
  assert.equal((await act(b, 'review_complaint', { ...light, ward: undefined, caller_name: 'Lakshmi' })).status, 'possible_duplicate');
  assert.equal((await act(b, 'register_complaint')).status, 'possible_duplicate', 'cannot skip the duplicate question');
  assert.equal((await act(b, 'join_complaint', { number: 'GS-1999-1' })).status, 'error');
  assert.equal((await act(b, 'join_complaint', { number: made.number })).status, 'joined');
  let [t] = await db.listTickets();
  assert.equal(t.affected, 2);
  assert.equal((await db.listTickets()).filter((x) => !x.is_sample).length, 1);

  await assert.rejects(db.resolveTicket(t.id, photo), /registered/);
  await db.assignTicket(t.id, 'Electrician');
  await assert.rejects(db.resolveTicket(t.id, 'nope'), /photo/);
  await db.resolveTicket(t.id, photo);
  assert.equal(await db.ringing(), null, 'does not ring at once');
  await db.requestCallback(t.id);
  assert.equal((await db.ringing()).id, t.id);
  assert.ok(await db.takeCallback(t.id));
  assert.equal(await db.takeCallback(t.id), undefined, 'only one phone can answer');

  const no = await newCall('callback', t.id);
  assert.equal((await act(no, 'review_complaint', light)).status, 'error', 'callback has its own tools');
  assert.equal((await act(no, 'record_feedback', { result: 'partly', comment: 'flickers' })).status, 'reopened');
  await db.assignTicket(t.id, 'Electrician');
  await db.resolveTicket(t.id, photo);
  const yes = await newCall('callback', t.id);
  assert.equal((await act(yes, 'record_feedback', { result: 'yes' })).status, 'closed');
  assert.equal((await act(yes, 'record_feedback', { result: 'no' })).status, 'closed', 'one answer per call');

  await db.endCall(yes.id, [{ who: 'bot', text: 'నమస్కారం' }]);
  const full = await db.getTicket(t.id);
  assert.deepEqual(full.history.map((h) => h.status), ['registered', 'registered', 'assigned', 'resolved', 'reopened', 'assigned', 'resolved', 'closed']);
  assert.equal(full.calls.at(-1).transcript[0].text, 'నమస్కారం');
});

test('a closed complaint is not a duplicate, and a different one gets its own number', async () => {
  const a = await newCall();
  assert.equal((await act(a, 'review_complaint', light)).status, 'read_back');
  assert.match((await act(a, 'register_complaint')).number, /00002$/);
  const b = await newCall();
  await act(b, 'review_complaint', { ...light, landmark: 'at the bus stop' });
  assert.match((await act(b, 'register_complaint', { different_problem: true })).number, /00003$/);
});

test('calls at the same moment never share a number', async () => {
  const calls = await Promise.all(Array.from({ length: 8 }, () => newCall()));
  const made = await Promise.all(calls.map((c) => db.registerTicket(c.id, { ...light, category: 'road' })));
  assert.equal(new Set(made.map((t) => t.number)).size, 8);
});

test('a recording is kept once, listed, and cleared with the demo', async () => {
  const c = await newCall();
  const audio = Buffer.from([26, 69, 0, 255, 128]);
  await db.saveRecording(c.id, 'audio/webm', audio);
  await db.saveRecording(c.id, 'audio/webm', Buffer.from([1]));
  const kept = await db.getRecording(c.id);
  assert.deepEqual([kept.type, ...kept.audio], ['audio/webm', ...audio]);
  const row = (await db.listCalls()).find((x) => x.id === c.id);
  assert.ok(row.recorded && row.number === null, 'listed even without a complaint');
  await db.resetDemo();
  await assert.rejects(db.getRecording(c.id), /No recording/);
});

test('calls without a complaint wait for a call back, and spam does not', async () => {
  const find = async (c, state) => (await db.listCalls(state)).find((x) => x.id === c.id);
  const waiting = await newCall();
  assert.equal((await find(waiting)).state, 'on_call');
  await act(waiting, 'review_complaint', { ...light, landmark: 'near the tank' });
  await db.endCall(waiting.id, []);
  assert.equal((await find(waiting, 'to_call_back')).draft.landmark, 'near the tank', 'what was said so far is kept');
  const advert = await newCall();
  await act(advert, 'end_call', { reason: 'spam', note: 'Loan advertisement' });
  await db.endCall(advert.id, []);
  assert.equal((await find(advert, 'spam')).spam_by, 'Voice bot');
  assert.equal(await db.countToCallBack(), 1);
  await db.markSpam(advert.id, false, 'Panchayat Secretary');
  assert.ok(await find(advert, 'to_call_back')); assert.equal(await db.countToCallBack(), 2);
  assert.throws(() => db.markCalledBack(advert.id, ''), /Write what/);
  await db.markCalledBack(advert.id, 'Wants a water connection');
  assert.equal((await find(advert)).state, 'called_back'); assert.equal(await db.countToCallBack(), 1);
  const t = await db.registerTicket(advert.id, { ...light, ward: 2, caller_name: '' }, 'Panchayat Secretary');
  assert.equal((await find(advert)).number, t.number);
  assert.equal((await db.getTicket(t.id)).history[0].actor, 'Panchayat Secretary');
  const done = await newCall();
  await act(done, 'review_complaint', light); await act(done, 'register_complaint');
  assert.ok((await find(done)).number);
  assert.equal((await act(done, 'end_call', { reason: 'spam' })).status, 'ok');
  assert.equal((await find(done)).state, 'complaint', 'a saved complaint is never spam');
  await assert.rejects(db.markSpam(done.id, true, 'x'), /already has a complaint/);
  await db.resetDemo();
});

test('instructions carry the fixed lines and only known tools', () => {
  const s = instructions({ kind: 'complaint' });
  for (const n of tools('complaint').map((x) => x.name)) assert.ok(s.includes(n), n);
  const c = instructions({ kind: 'callback', ticket: light });
  for (const n of tools('callback').map((x) => x.name)) assert.ok(c.includes(n), n);
  assert.ok(!/undefined|null/.test(s + c));
});

test('reset starts again at 00001 and keeps the samples', async () => {
  await db.resetDemo();
  const left = await db.listTickets();
  assert.ok(left.length > 5 && left.every((t) => t.is_sample));
  const a = await newCall();
  await act(a, 'review_complaint', light);
  assert.match((await act(a, 'register_complaint')).number, /00001$/);
  await db.resetDemo();
});
