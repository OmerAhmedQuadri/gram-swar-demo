import { cookies } from 'next/headers';
import { GoogleGenAI } from '@google/genai';
import { config } from '@/gram.config.js';
import * as db from '@/lib/db.js';
import { instructions, liveConfig, liveModel, liveVoice, tools, readDetails, runTool } from '@/lib/bot.js';
import { callVillager, canCallOut, cleanLines, endKey, phoneRecording, withReply } from '@/lib/phone.js';
import { version } from '@/lib/version.js';
import { COOKIE, same, signedIn, setupProblem, ticketFor } from '@/lib/auth.js';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const { UserError } = db;
const id = (v) => {
  if (!/^\d{1,9}$/.test(v)) throw new UserError('That complaint does not exist.');
  return Number(v);
};
const uuid = (v) => {
  if (!/^[0-9a-f-]{36}$/i.test(v ?? '')) throw new UserError('That call does not exist.');
  return v;
};

// A short-lived key for one call, so the real key never reaches the browser.
async function voiceKey() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new UserError('Add GEMINI_API_KEY to .env.local, then restart the app.');
  const preferred = process.env.GEMINI_API_VERSION || 'v1beta';
  const baseUrl = process.env.GEMINI_BASE_URL || undefined; // only set in tests
  let last;
  for (const apiVersion of new Set([preferred, 'v1beta', 'v1alpha'])) {
    try {
      const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion, baseUrl } });
      const now = Date.now();
      const token = await ai.authTokens.create({
        config: {
          uses: 1,
          expireTime: new Date(now + (config.call.maxMinutes + 5) * 60_000).toISOString(),
          newSessionExpireTime: new Date(now + 2 * 60_000).toISOString(),
        },
      });
      return { token: token.name, apiVersion, baseUrl, model: liveModel() };
    } catch (e) {
      last = e;
    }
  }
  console.error('Voice key failed:', last?.message);
  throw new UserError('Google did not accept the voice request. Check GEMINI_API_KEY and the free limit in AI Studio.');
}

const cleanTranscript = (t) =>
  (Array.isArray(t) ? t : []).slice(0, 500).map((l) => ({ who: l?.who === 'bot' ? 'bot' : 'caller', text: String(l?.text ?? '').slice(0, 2000) })).filter((l) => l.text.trim());

const MAX_RECORDING = 8_000_000; // about 8 minutes, well under nginx's 10 MB limit

const routes = {
  'GET tickets': async () => ({ tickets: await db.listTickets(), toCallBack: await db.countToCallBack(), version: version() }),
  'GET tickets/:id': ([, n]) => db.getTicket(id(n)),
  'POST tickets/:id/assign': ([, n], b) => db.assignTicket(id(n), b.assignee),
  'POST tickets/:id/resolve': async ([, n], b) => {
    await db.resolveTicket(id(n), b.photo, String(b.note ?? '').slice(0, 300));
    await callVillager(id(n)).catch(() => {}); // the work is saved, and the dashboard offers to call again
  },
  'POST tickets/:id/callback': async ([, n]) => {
    await db.requestCallback(id(n));
    await callVillager(id(n));
  },
  'POST reset': () => db.resetDemo(),

  'GET callback': async () => ({ ticket: await db.ringing(), version: version() }),
  'POST callback/:id/decline': async ([, n]) => void (await db.takeCallback(id(n))),

  // Starts a web call. A phone line does not use this.
  'POST voice/start': async (_, b) => {
    const kind = b.kind === 'callback' ? 'callback' : 'complaint';
    const language = config.languages[b.language] ? b.language : 'te';
    const key = await voiceKey();
    let ticket = null;
    if (kind === 'callback') {
      ticket = await db.takeCallback(id(String(b.ticket)));
      if (!ticket) throw new UserError('This call has already been answered.');
    }
    const call = await db.createCall({ kind, channel: 'web', ticketId: ticket?.id, callerNumber: config.demoCaller });
    return { call: call.id, ...key, config: liveConfig({ kind, language, ticket, voice: liveVoice() }) };
  },
  'GET calls/:id': async ([, state]) => ({ calls: await db.listCalls(state) }), // all, to_call_back or spam
  'POST calls/:id/spam': ([, c], b) => db.markSpam(uuid(c), b.spam === true, 'Panchayat Secretary'),
  'POST calls/:id/called-back': ([, c], b) => db.markCalledBack(uuid(c), String(b.note ?? '').trim().slice(0, 300)),
  'POST calls/:id/recording': async ([, c], _, request) => {
    const type = (request.headers.get('content-type') ?? '').split(';')[0];
    if (!['audio/webm', 'audio/mp4', 'audio/ogg'].includes(type)) throw new UserError('That is not a call recording.');
    if (Number(request.headers.get('content-length')) > MAX_RECORDING) throw new UserError('The recording is too large to save.');
    const audio = Buffer.from(await request.arrayBuffer());
    if (!audio.length || audio.length > MAX_RECORDING) throw new UserError('The recording is empty or too large to save.');
    await db.saveRecording(uuid(c), type, audio);
  },
  'GET calls/:id/recording': async ([, c]) => {
    const call = await db.getCall({ id: uuid(c) });
    const { type, audio } = call?.app_id ? await phoneRecording(call) : await db.getRecording(uuid(c));
    return new Response(audio, { headers: { 'content-type': type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
  },
  // The Secretary turns a call into a complaint, after checking or correcting the details.
  'POST calls/:id/register': async ([, c], b) => {
    const by = 'Panchayat Secretary';
    const call = await db.getCall({ id: uuid(c) });
    if (!call) throw new UserError('That call does not exist.');
    if (call.ticket_id) throw new UserError('This call already has a complaint.');
    const { details, wrong } = readDetails(b);
    if (b.same_as) return db.joinTicket(call.id, String(b.same_as).slice(0, 30), details.caller_name, by);
    if (wrong) throw new UserError(wrong === 'ward' ? `Choose a ward from 1 to ${config.wards}.` : 'Choose a category.');
    if (!details.description_en || !details.landmark) throw new UserError('Write the problem and the place.');
    details.description ||= details.description_en;
    if (b.new_problem !== true) {
      const same = await db.findSimilar(details);
      if (same.length) return { same };
    }
    return db.registerTicket(call.id, details, by);
  },
  'POST calls/:id/end': async ([, c], b) => void (await db.endCall(uuid(c), cleanTranscript(b.transcript))),

  // Every channel uses this one, including a phone line later.
  'POST bot': async (_, b) => {
    let call = b.call ? await db.getCall({ id: uuid(b.call) }) : null;
    if (!b.call && b.phone_call_id) {
      const externalId = String(b.phone_call_id).slice(0, 200);
      call = (await db.getCall({ externalId })) ?? (await db.createCall({ kind: 'complaint', channel: 'phone', externalId, callerNumber: String(b.caller_number ?? '').slice(0, 20) }));
    }
    if (!call) return withReply({ status: 'error', message: 'This is a test without a real call, so nothing was saved.' });
    return withReply(await runTool(call, String(b.tool), b.args ?? b));
  },
  // The provider reports every finished call here, so calls without a complaint are kept too.
  'POST bot/call-ended': async (_, b) => {
    const externalId = String(b.interaction_id ?? '').slice(0, 200);
    let call = b.webhook_config?.metadata?.call ? await db.getCall({ id: uuid(b.webhook_config.metadata.call) }) : externalId ? await db.getCall({ externalId }) : null;
    if (!call && !externalId) throw new UserError('That call does not exist.');
    call ??= await db.createCall({ kind: 'complaint', channel: 'phone', externalId, callerNumber: String(b.user_phone_number ?? '').slice(0, 20) });
    await db.endPhoneCall(call.id, { transcript: cleanLines(b.interaction_transcript), externalId, appId: externalId ? String(b.app_id ?? '').slice(0, 200) : '' });
  },
  'GET bot/setup': async (_, __, request) => {
    const kind = new URL(request.url).searchParams.get('kind') === 'callback' ? 'callback' : 'complaint';
    const ticket = { caller_name: 'the villager', description_en: '{problem}', landmark: '{place}' };
    return { instructions: instructions({ kind, ticket, phone: true }), tools: tools(kind), canCallOut: canCallOut() };
  },
};

function match(method, path) {
  for (const [key, run] of Object.entries(routes)) {
    const [m, p] = key.split(' ');
    const parts = p.split('/');
    if (m === method && parts.length === path.length && parts.every((s, i) => s === ':id' || s === path[i])) return { key, run };
  }
}

async function handle(request, { params }) {
  const { path } = await params;
  const problem = setupProblem();
  if (problem) return Response.json({ error: problem }, { status: 503 });
  try {
    const body = request.method === 'POST' && path.at(-1) !== 'recording' ? await request.json().catch(() => ({})) : {};
    if (request.method === 'POST' && path.join('/') === 'login') {
      if (!process.env.DEMO_PASSCODE || !same(String(body.passcode ?? ''), process.env.DEMO_PASSCODE)) return Response.json({ error: 'That passcode is not right.' }, { status: 401 });
      (await cookies()).set(COOKIE, ticketFor(process.env.DEMO_PASSCODE), { httpOnly: true, sameSite: 'lax', secure: new URL(request.url).protocol === 'https:', path: '/', maxAge: 60 * 60 * 24 * 14 });
      return Response.json({ ok: true });
    }
    const found = match(request.method, path);
    if (!found) return Response.json({ error: 'Not found.' }, { status: 404 });
    const callback = body?.webhook_config?.metadata;
    const provider = found.key.includes(' bot') && (same(request.headers.get('x-bot-secret'), process.env.BOT_SECRET)
      || (found.key === 'POST bot/call-ended' && Boolean(process.env.BOT_SECRET && callback?.call) && same(String(callback.key ?? ''), endKey(callback.call))));
    if (!provider && !(await signedIn())) return Response.json({ error: 'Sign in first.' }, { status: 401 });
    const result = await found.run(path, body ?? {}, request);
    return result instanceof Response ? result : Response.json(result ?? { ok: true });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error(e);
    return Response.json({ error: 'Something went wrong on the server. Check the terminal for details.' }, { status: 500 });
  }
}
export { handle as GET, handle as POST };
