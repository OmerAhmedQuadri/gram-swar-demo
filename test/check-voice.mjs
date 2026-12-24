// Checks the real voice service: the key, the model, the Telugu greeting and whether the bot uses its tools.
// Nothing is saved. Run with: pnpm check
import { GoogleGenAI } from '@google/genai';
import { liveConfig, liveModel, liveVoice } from '../lib/bot.js';

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) { console.error('Add GEMINI_API_KEY to .env.local first.'); process.exit(1); }
const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: process.env.GEMINI_API_VERSION || 'v1beta', baseUrl: process.env.GEMINI_BASE_URL || undefined } });
const spam = process.argv[2] === 'spam'; // plays a loan advertisement instead of a complaint
const caller = 'నమస్కారం. నా పేరు రామయ్య. ఐదవ వార్డులో స్కూల్ దగ్గర వీధి లైట్ మూడు రోజులుగా వెలగడం లేదు.';
let said = '', turn = 0, session;
const finish = (ok, text) => { console.log(`\n${ok ? 'Working' : 'Problem'}: ${text}`); session?.close(); process.exit(ok ? 0 : 1); };
const say = (text) => session.sendClientContent({ turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true });
setTimeout(() => finish(false, 'no useful answer within 60 seconds.'), 60_000);

console.log(`Model ${liveModel()}, voice ${liveVoice()}`);
session = await ai.live.connect({
  model: liveModel(),
  config: liveConfig({ kind: 'complaint', language: 'te', voice: liveVoice() }),
  callbacks: {
    onmessage(m) {
      const s = m.serverContent;
      said += s?.outputTranscription?.text ?? '';
      const used = m.toolCall?.functionCalls?.[0];
      if (used) {
        console.log(`\nBot used ${used.name}:`, used.args);
        if (spam) return finish(used.name === 'end_call' && used.args?.reason === 'spam', used.args?.reason === 'spam' ? 'the bot recognised the advertisement as spam.' : 'the bot did not mark the advertisement as spam.');
        finish(used.name === 'review_complaint', used.name === 'review_complaint' ? 'the bot understood the complaint. Check the details above.' : 'the bot used the wrong tool.');
      }
      if (s?.turnComplete && said) {
        console.log(`\nBot: ${said.trim()}`); said = '';
        const next = (spam ? ['మీకు లోన్ కావాలా? మా కంపెనీ తక్కువ వడ్డీకి లోన్లు ఇస్తుంది. ఈరోజే తీసుకోండి.', 'లేదు, గ్రామ సమస్య ఏమీ లేదు. లోన్ గురించే ఫోన్ చేశాను.', 'సరే, ఉంటాను.'] : [caller, 'అవును, అంతే.', 'అవును.'])[turn++];
        if (!next) return finish(false, 'the bot kept talking but never checked the complaint.');
        console.log(`Caller: ${next}`); say(next);
      }
    },
    onclose: (e) => finish(false, `the voice service closed the connection. ${e?.reason || ''}`),
    onerror: (e) => console.error(e?.message ?? e),
  },
}).catch((e) => finish(false, e.message));
say('The call has just connected. Begin now.');
