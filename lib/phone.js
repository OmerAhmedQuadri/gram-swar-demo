// The phone line (Sarvam Voice Agents). Everything that only this provider needs is here.
import { createHmac } from 'node:crypto';
import { config } from '../gram.config.js';
import * as db from './db.js';

const BASE = () => process.env.SARVAM_BASE_URL || 'https://apps.sarvam.ai/api'; // only changed in tests
const NEEDED = ['SARVAM_API_KEY', 'SARVAM_ORG_ID', 'SARVAM_WORKSPACE_ID', 'SARVAM_CALLBACK_APP_ID', 'SARVAM_CALLBACK_APP_VERSION', 'SARVAM_CONNECTION_ID', 'SARVAM_PHONE_NUMBER', 'BOT_SECRET', 'PUBLIC_URL'];
export const canCallOut = () => NEEDED.every((k) => process.env[k]);

// Sent with every call back and returned when it ends, because Sarvam cannot send our secret header there.
export const endKey = (callId) => createHmac('sha256', process.env.BOT_SECRET ?? '').update(`ended:${callId}`).digest('hex');

export const cleanLines = (turns) =>
  (Array.isArray(turns) ? turns : []).slice(0, 500)
    .map((t) => ({ who: t?.role === 'agent' ? 'bot' : 'caller', text: String(t?.indic_text || t?.en_text || '').slice(0, 2000) }))
    .filter((l) => l.text.trim());

// The provider shows the bot only the fields we choose, so "reply" holds the whole answer as plain text.
const plain = (v) => (Array.isArray(v) ? v.map((x, i) => `(${i + 1}) ${plain(x)}`).join(' ')
  : v && typeof v === 'object' ? Object.entries(v).filter(([, x]) => x != null && x !== '').map(([k, x]) => `${k}: ${plain(x)}`).join('; ')
  : String(v));
export const withReply = (answer) => ({ ...answer, reply: plain(answer) });

// The greeting names the problem in the caller's own words, so it follows the script they were written in.
export function callbackGreeting(ticket) {
  const problem = (ticket.description || ticket.description_en).replace(/[\s.।!?]+$/, '');
  const [code, name] = /[\u0C00-\u0C7F]/.test(problem) ? ['te', 'Telugu'] : /[\u0900-\u097F]/.test(problem) ? ['hi', 'Hindi'] : ['en', 'English'];
  return { initial_bot_message: config.lines.phoneCallback[code].replace('{problem}', problem), initial_language_name: name };
}

// An incoming call shows an Indian number as 0 and ten digits. An outgoing call needs +91.
export function dialable(number) {
  const digits = String(number).replace(/\D/g, '').replace(/^0+/, '');
  return digits.length === 10 ? `+91${digits}` : `+${digits}`;
}

async function dial(ticket, call, number) {
  const e = process.env;
  const r = await fetch(`${BASE()}/outbounds/v1/orgs/${e.SARVAM_ORG_ID}/workspaces/${e.SARVAM_WORKSPACE_ID}/outbounds`, {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: { 'content-type': 'application/json', 'x-api-key': e.SARVAM_API_KEY },
    body: JSON.stringify({
      app_config: {
        app_id: e.SARVAM_CALLBACK_APP_ID,
        app_version: Number(e.SARVAM_CALLBACK_APP_VERSION),
        connection_config: { connection_id: e.SARVAM_CONNECTION_ID, agent_phone_number: e.SARVAM_PHONE_NUMBER },
        agent_variables: { call_id: call.id, problem: ticket.description || ticket.description_en, place: ticket.landmark || 'not given' },
        app_overrides: callbackGreeting(ticket),
      },
      user_config: { user_phone_number: dialable(number) },
      webhook_config: { url: `${e.PUBLIC_URL.replace(/\/$/, '')}/api/bot/call-ended`, metadata: { call: call.id, key: endKey(call.id) } },
    }),
  });
  if (!r.ok) throw new Error(`Sarvam answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
}

// Rings the villager who made the complaint. Does nothing for a complaint that did not come by phone.
export async function callVillager(ticketId) {
  if (!canCallOut()) return;
  const number = await db.villagerPhone(ticketId);
  const ticket = number && (await db.takeCallback(ticketId));
  if (!ticket) return;
  const call = await db.createCall({ kind: 'callback', channel: 'phone', ticketId, callerNumber: number });
  try {
    await dial(ticket, call, number);
  } catch (e) {
    console.error('Call back failed:', e.message);
    await db.endCall(call.id, []);
    throw new db.UserError(`The call could not be placed. Wait a minute, then press "Call the villager" again. (${e.message.slice(0, 160)})`);
  }
}

export async function phoneRecording(call) {
  const e = process.env;
  if (!e.SARVAM_API_KEY || !e.SARVAM_ORG_ID || !e.SARVAM_WORKSPACE_ID) throw new db.UserError('Add the Sarvam settings to .env.local to play phone calls here.');
  const r = await fetch(`${BASE()}/analytics/v1/${e.SARVAM_ORG_ID}/${e.SARVAM_WORKSPACE_ID}/${encodeURIComponent(call.app_id)}/recordings/${encodeURI(call.external_id)}`, { headers: { 'x-api-key': e.SARVAM_API_KEY }, signal: AbortSignal.timeout(25_000) });
  if (r.status === 404) throw new db.UserError('The recording is not ready yet. Try again in a minute.');
  if (!r.ok) throw new Error(`Sarvam answered ${r.status} for a recording`);
  return { type: 'audio/wav', audio: r.body };
}
