// Runs every step of the demo in Chrome, with a stand-in for Google's voice service.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { chromium } from 'playwright-core';

const SHOTS = process.env.SHOTS ?? tmpdir();
const APP = 3123, VOICE = 3124;
const seen = { setups: [], audio: 0, tools: [], errors: [], interruptedAt: 0, urls: [] };
const tone = (s) => { const b = Buffer.alloc(24000 * 2 * s); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.sin(i / 9) * 6000, i * 2); return b.toString('base64'); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let script;

const server = http.createServer((q, r) => { seen.urls.push(q.method + ' ' + q.url.split('?')[0]); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ name: 'auth_tokens/test' })); });
new WebSocketServer({ server }).on('connection', (ws, q) => {
  seen.urls.push('WS ' + q.url.split('?')[0]);
  const send = (o) => ws.send(JSON.stringify(o));
  let reply;
  const bot = {
    async says(text, seconds = 0.4) { const half = Math.ceil(text.length / 2); for (const t of [text.slice(0, half), text.slice(half)]) send({ serverContent: { outputTranscription: { text: t }, modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: tone(seconds / 2) } }] } } }); send({ serverContent: { turnComplete: true } }); await wait(250); },
    async hears(text) { send({ serverContent: { inputTranscription: { text } } }); await wait(150); },
    async uses(name, args = {}) { const id = String(Math.random()); const p = new Promise((r) => (reply = r)); send({ toolCall: { functionCalls: [{ id, name, args }] } }); const m = await p; assert.equal(m.id, id); seen.tools.push([name, m.response.status]); return m.response; },
    async cutsOff() { send({ serverContent: { interrupted: true } }); await wait(100); },
  };
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.setup) { seen.setups.push(m.setup); send({ setupComplete: {} }); }
    if (m.realtimeInput?.audio) { seen.audio++; seen.rate = m.realtimeInput.audio.mimeType; seen.bytes = Buffer.from(m.realtimeInput.audio.data, 'base64').length; }
    if (m.toolResponse) reply(m.toolResponse.functionResponses[0]);
    if (m.clientContent) script(bot, ws).catch((e) => seen.errors.push(e.stack));
  });
});
server.listen(VOICE);

const app = spawn('pnpm', ['exec', 'next', 'start', '-p', APP], { env: { ...process.env, GRAM_DATA_DIR: process.env.DATABASE_URL ? '' : mkdtempSync(join(tmpdir(), 'gram-e2e-')), GEMINI_API_KEY: 'test', GEMINI_BASE_URL: `http://localhost:${VOICE}`, DEMO_PASSCODE: 'let-me-in', BOT_SECRET: 'phone-secret' }, detached: true });
app.stderr.on('data', (d) => seen.errors.push(String(d)));
const base = `http://localhost:${APP}`;
for (let i = 0; i < 60; i++) { if (await fetch(base).then(() => 1, () => 0)) break; await wait(500); }

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, permissions: ['microphone'] });
const watch = (p, n) => { p.on('pageerror', (e) => seen.errors.push(`${n}: ${e}`)); p.on('console', (m) => m.type() === 'error' && !/401/.test(m.text()) && seen.errors.push(`${n}: ${m.text()}`)); };
const shot = (p, n) => p.screenshot({ path: join(SHOTS, `${n}.png`) });
const step = (t) => console.log('ok  ', t);

try {
  assert.equal((await fetch(`${base}/api/tickets`)).status, 401);
  assert.equal((await fetch(`${base}/api/bot`, { method: 'POST', body: '{}', headers: { 'x-bot-secret': 'wrong' } })).status, 401);
  const desk = await ctx.newPage(); watch(desk, 'desk');
  await desk.goto(base); await desk.fill('#passcode', 'nope'); await desk.click('text=Sign in'); await desk.waitForSelector('text=That passcode is not right');
  await desk.fill('#passcode', 'let-me-in'); await desk.click('text=Sign in'); await desk.waitForSelector('.register li'); await desk.waitForTimeout(400); await shot(desk, '1-desk');
  step('closed without a passcode, opens with it');

  const phone = await ctx.newPage(); watch(phone, 'phone'); await phone.goto(`${base}/call`); await shot(phone, '2-phone');
  const light = { category: 'streetlight', priority: 'medium', description: 'స్కూల్ దగ్గర వీధి లైట్ మూడు రోజులుగా వెలగడం లేదు', description_en: 'Streetlight near the school has been off for three days', landmark: 'near the school', since: '3 days', caller_name: 'Ramaiah' };
  script = async (bot) => {
    await bot.says('నమస్కారం! గ్రామ స్వర్ ఫిర్యాదుల కేంద్రానికి స్వాగతం. మీ సమస్య ఏమిటో చెప్పండి.');
    await bot.hears('స్కూల్ దగ్గర లైట్ మూడు రోజులుగా వెలగడం లేదు. నా పేరు రామయ్య.');
    assert.equal((await bot.uses('review_complaint', { ...light, ward: 5 })).status, 'read_back');
    bot.says('ఐదవ వార్డులో స్కూల్ దగ్గర లైట్ వెలగడం లేదు. నేను చెప్పింది సరిగ్గా ఉందా?', 6);
    await wait(700); await bot.cutsOff(); await bot.hears('కాదు, ఆరవ వార్డు.');
    await bot.uses('review_complaint', { ...light, ward: 6 });
    await bot.says('ఆరవ వార్డు. సరిగ్గా ఉందా?'); await bot.hears('అవును.');
    const r = await bot.uses('register_complaint'); await bot.says(`మీ ఫిర్యాదు నంబర్ ${r.number}.`);
    await bot.uses('end_call');
  };
  await phone.click('.big.green'); await phone.waitForSelector('.voice.on'); await phone.waitForTimeout(1500); await shot(phone, '3-talking');
  await phone.waitForSelector('text=Call ended', { timeout: 20000 }); await phone.waitForSelector('audio'); await phone.waitForSelector('text=Recording saved'); await shot(phone, '4-ended');
  assert.deepEqual(await phone.$$eval('.lines li', (l) => l.map((x) => x.className)), ['bot', 'caller', 'bot', 'caller', 'bot', 'caller', 'bot']);
  assert.ok(await phone.$('text=/registered/'));
  const size = await phone.evaluate(async () => (await (await fetch(document.querySelector('audio').src)).blob()).size); assert.ok(size > 5000, `recording ${size}`);
  assert.ok(seen.audio > 20 && seen.rate === 'audio/pcm;rate=16000' && seen.bytes === 3200, JSON.stringify(seen));
  const s = seen.setups[0]; assert.ok(s.systemInstruction && s.tools[0].functionDeclarations.length === 4 && s.inputAudioTranscription && s.outputAudioTranscription);
  step(`complaint by voice, corrected mid-sentence, recorded (${Math.round(size / 1024)} KB)`);

  await desk.waitForSelector('.alert >> text=/New complaint GS-/'); await shot(desk, '5-alert'); step('dashboard shows it without a refresh');
  script = async (bot) => {
    await bot.says('నమస్కారం!'); await bot.hears('లైట్ లేదు.');
    const r = await bot.uses('review_complaint', { ...light, caller_name: 'Lakshmi' }); assert.equal(r.status, 'possible_duplicate');
    await bot.uses('join_complaint', { number: r.open_complaints[0].number }); await bot.uses('end_call');
  };
  await phone.click('.big.green'); await phone.waitForSelector('text=/Added to complaint/', { timeout: 15000 });
  await desk.waitForSelector('.alert >> text=/now affects 2 citizens/'); step('second caller joins the same complaint');

  await desk.click('.alert >> text=Open'); await desk.selectOption('#assignee', 'Electrician'); await desk.click('.action >> text=Assign >> nth=-1'); await desk.waitForSelector('#photo');
  const png = join(tmpdir(), 'work.png'); writeFileSync(png, await desk.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }));
  await desk.setInputFiles('#photo', png); await desk.waitForSelector('.action img'); await desk.click('text=Mark as fixed'); await desk.waitForSelector('.panel .status.resolved'); await shot(desk, '6-resolved');
  step('assigned, then fixed with a photo');

  await phone.waitForSelector('text=Incoming call', { timeout: 15000 }); await shot(phone, '7-ringing');
  script = async (bot) => { await bot.says('సమస్య పరిష్కరించబడిందా?'); await bot.hears('లేదు'); await bot.uses('record_feedback', { result: 'no', comment: 'Still dark' }); await bot.uses('end_call'); };
  await phone.click('.big.green'); await desk.waitForSelector('.panel .status.reopened', { timeout: 15000 }); step('villager says no, complaint opens again');
  await phone.waitForSelector('text=Call ended');

  await desk.waitForSelector('#assignee'); await desk.click('.action >> text=Assign >> nth=-1'); await desk.waitForSelector('#photo'); await desk.setInputFiles('#photo', png); await desk.waitForSelector('.action img'); await desk.click('text=Mark as fixed');
  await phone.waitForSelector('text=Incoming call', { timeout: 15000 }); await phone.click('.big.red'); await desk.waitForSelector('text=Call the villager'); await desk.click('button:has-text("Call the villager")'); await phone.waitForSelector('text=Incoming call', { timeout: 15000 });
  script = async (bot, ws) => { await bot.says('సమస్య పరిష్కరించబడిందా?'); await bot.hears('అవును, వెలుగుతోంది.'); await bot.uses('record_feedback', { result: 'yes' }); await bot.uses('end_call'); };
  await phone.click('.big.green'); await desk.waitForSelector('.panel .status.closed', { timeout: 15000 }); await phone.waitForSelector('text=Call ended'); await desk.waitForTimeout(2500); await desk.evaluate(() => document.querySelector('.panel').scrollTo(0, 380)); await shot(desk, '8-closed');
  step('declined, called again, villager says yes, complaint closes');

  script = async (bot, ws) => { await bot.says('నమస్కారం!'); ws.close(1011, 'quota'); };
  await phone.click('.big.green'); await phone.waitForSelector('text=The call dropped'); step('a dropped call is explained');

  await phone.waitForTimeout(500); assert.equal(await phone.$('text=/did not reach the dashboard/'), null);
  await desk.click('nav >> text=Calls'); await desk.waitForFunction(() => document.querySelectorAll('.panel details').length === 5); await shot(desk, '10-calls');
  await desk.click('.panel summary >> nth=0'); await desk.waitForSelector('.panel details[open] >> text=Listen to the call'); assert.match(await desk.textContent('.panel summary >> nth=0'), /No complaint saved/);
  await desk.click('.panel summary >> nth=4'); await desk.click('.panel details:nth-of-type(5) >> text=Listen to the call');
  await desk.waitForFunction(() => { const a = document.querySelector('.panel audio'); return a && a.duration > 1 && a.duration < 60 && !a.paused && a.currentTime > 0.3; }); await shot(desk, '11-listen');
  const link = await desk.evaluate(async () => { const { calls } = await (await fetch('/api/calls/all')).json(); return `/api/calls/${calls[0].id}/recording`; });
  assert.equal((await fetch(base + link)).status, 401); assert.equal((await fetch(base + link, { method: 'POST', body: 'x', headers: { 'content-type': 'audio/webm' } })).status, 401);
  const cookie = (await ctx.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
  assert.equal((await fetch(base + link, { method: 'POST', body: 'x', headers: { cookie, 'content-type': 'text/html' } })).status, 400);
  step('every call can be heard on the dashboard, after signing in');

  assert.match(await desk.textContent('nav'), /1 to call back/);
  script = async (bot) => { await bot.says('నమస్కారం!'); await bot.hears('లోన్ కావాలా?'); await bot.uses('end_call', { reason: 'spam', note: 'Loan advertisement' }); };
  await phone.click('.big.green'); await phone.waitForSelector('text=Call ended', { timeout: 15000 });
  await desk.click('.views >> text=Spam'); await desk.waitForFunction(() => document.querySelectorAll('.panel details').length === 1); await desk.click('.panel summary'); await desk.waitForSelector('text=Voice bot: Loan advertisement'); await shot(desk, '12-spam');
  await desk.click('text="Not spam"'); await desk.waitForSelector('text=No spam calls'); await desk.waitForSelector('nav >> text=/2 to call back/');
  await desk.click('.views >> text=To call back'); await desk.waitForFunction(() => document.querySelectorAll('.panel details').length === 2); await desk.click('.panel summary >> nth=0'); await desk.waitForSelector('text=Marked as not spam by');
  await desk.fill('.panel input[name=note] >> nth=0', 'Has a water problem in ward 2'); await shot(desk, '13-call-back'); await desk.click('text=Mark as called back >> nth=0');
  await desk.waitForFunction(() => document.querySelectorAll('.panel details').length === 1); await desk.waitForSelector('nav >> text=/1 to call back/');
  step('spam can be cleared by the Secretary, and a call back is written down');

  script = async (bot) => { await bot.says('నమస్కారం!'); await bot.uses('review_complaint', { ...light, category: 'water', ward: 3, description_en: 'No water', landmark: 'near the tank', caller_name: 'Sita' }); await bot.uses('end_call', { reason: 'spam', note: 'Marked by mistake' }); };
  await phone.click('.big.green'); await phone.waitForSelector('text=Call ended', { timeout: 15000 });
  await desk.click('.views >> text=Spam'); await desk.click('.panel summary >> nth=0'); await desk.click('text=Not spam, register complaint');
  assert.equal(await desk.inputValue('[name=description_en]'), 'No water'); assert.equal(await desk.inputValue('[name=ward]'), '3'); await shot(desk, '14-register');
  await desk.fill('[name=description_en]', 'No water for two days'); await desk.selectOption('[name=ward]', '4'); await desk.selectOption('[name=priority]', 'high'); await desk.click('.fields >> text="Register complaint"');
  await desk.waitForSelector('.panel h2:has-text("GS-")'); await desk.waitForSelector('.panel >> text=No water for two days'); assert.match(await desk.textContent('.panel .facts'), /Ward 4.*High/s); assert.match(await desk.textContent('.panel .history'), /Complaint by SitaPanchayat Secretary/);
  await desk.waitForTimeout(2500); assert.equal(await desk.$('.alert'), null, 'no alert about their own work'); await shot(desk, '15-registered');
  script = async (bot, ws) => { await bot.says('నమస్కారం!'); ws.close(1011, 'quota'); };
  await phone.click('.big.green'); await phone.waitForSelector('text=The call dropped');
  await desk.click('nav >> text=Calls'); await desk.click('.panel summary >> nth=0'); await desk.click('.panel details[open] >> text=Register complaint');
  await desk.fill('[name=description_en]', 'Tap is dry'); await desk.selectOption('[name=category]', 'water'); await desk.selectOption('[name=ward]', '4'); await desk.fill('[name=landmark]', 'near the tank'); await desk.click('.fields >> text="Register complaint"');
  await desk.waitForSelector('text=Is it one of these open complaints?'); await shot(desk, '16-same'); await desk.click('text=Add this caller to it'); await desk.waitForSelector('.panel h2:has-text("GS-")'); await desk.waitForSelector('.panel >> text=/^2 \\(/');
  step('a spam call becomes a complaint with corrected details, and a repeat joins it');

  for (const [p, path] of [[phone, '**/api/callback'], [desk, '**/api/tickets']]) {
    if (p === desk) await desk.click('.panel >> text=Close');
    await p.evaluate(() => { window.old = true; });
    await p.route(path, async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, json: { ...(await a.json()), version: 'newer' } }); }, { times: 1 });
    await p.waitForFunction(() => !window.old, null, { timeout: 10000 });
  }
  await desk.waitForSelector('.register li'); await desk.click('.register li >> nth=0'); await desk.waitForSelector('.panel .rec >> text=Listen to the call'); await shot(desk, '17-ticket-rec');
  await desk.click('.panel >> text=Close'); await desk.selectOption('.filters label:nth-child(2) select', 'none'); assert.ok(await desk.$('.bars >> text=Others (no ward)')); await desk.selectOption('.filters label:nth-child(2) select', ''); await desk.click('nav >> text=Calls');
  step('open pages refresh after an update, and a complaint shows its recordings');

  const viaPhone = (tool, args) => fetch(`${base}/api/bot`, { method: 'POST', headers: { 'x-bot-secret': 'phone-secret', 'content-type': 'application/json' }, body: JSON.stringify({ phone_call_id: 'abc', tool, args }) }).then((r) => r.json());
  assert.equal((await viaPhone('review_complaint', { ...light, category: 'water', ward: 2 })).status, 'read_back'); assert.match((await viaPhone('register_complaint')).number, /00003$/);
  assert.equal((await fetch(`${base}/api/tickets`, { headers: { 'x-bot-secret': 'phone-secret' } })).status, 401); step('a phone line can use the same bot, and only the bot');

  await desk.setViewportSize({ width: 390, height: 800 }); await desk.click('.panel >> text=Close'); await shot(desk, '9-mobile');
  assert.ok(await desk.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await phone.setViewportSize({ width: 390, height: 800 }); assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await desk.click('text=Start a new demo'); await desk.click('text="Clear"'); await desk.waitForFunction(() => [...document.querySelectorAll('.no')].every((x) => x.textContent.startsWith('SAMPLE'))); step('fits a phone screen, and resets for the next take');
  assert.deepEqual(seen.errors.filter((e) => !/ExperimentalWarning|trace-warnings/.test(e)), []); step('no errors in either page');
} catch (e) {
  console.error('FAILED', e, seen.errors, seen.tools, seen.urls.slice(-6)); process.exitCode = 1;
  for (const [i, p] of ctx.pages().entries()) await shot(p, `fail-${i}`);
} finally { await browser.close(); process.kill(-app.pid); server.close(); process.exit(); }
