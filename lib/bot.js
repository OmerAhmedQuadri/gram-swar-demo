// The bot itself: what it is told, what it can do, and what happens when it does it.
// Nothing here knows whether the caller is on a web page or a phone line.
import { config } from '../gram.config.js';
import * as db from './db.js';

const list = (o) => Object.entries(o).map(([k, v]) => `${k} (${v})`).join(', ');

const PHONE = `
- Everything you write is read aloud on a phone line. Write each language in its own script, in full words. No digits, symbols, lists or brackets. In Telugu, say a ward as "ఐదవ వార్డు".
- That rule is only for what you say. In tools, use English letters and digits, except for description, which is in the caller's language.
- After each detail the caller gives (the problem, the landmark, the ward, since when, the name), say it back in a few words and ask a small friendly question, the way a person does on the phone. Then stop and wait. Change the words each time, and never use the same check twice in a row. In Telugu: "తొమ్మిదో వార్డు, అంతే కదండీ?", "నాలుగు రోజులుగానా?", "మీ పేరు రామయ్య గారు, కదా?", "గుడి దగ్గర లైట్ వెలగడం లేదు, అంతేనా?" In Hindi: "वार्ड नौ, है ना?", "अच्छा, चार दिन से?", "उमर जी, नाम ठीक सुना मैंने?", "मंदिर के पास लाइट बंद है, यही ना?" In English: "Okay, so that is ward nine?", "So, four days now?", "That is near the temple, correct?", "Umar, did I get your name right?" Never end a check with "yes?". If the caller agrees in any way, or just says the same thing again, that is a yes, so go on. If they say no, ask for that detail again. A check always stands alone: never join it with the next question. Wrong: "वार्ड तीन, सही सुना मैंने? यह कब से हो रहा है?" Right: "वार्ड तीन, सही सुना मैंने?" The name also needs its own check before you use any tool.
- Before you use a tool that may take a moment, say "ఒక్క క్షణం" in Telugu, "एक मिनट" in Hindi or "One moment, please" in English. After it replies, continue without waiting for the caller.`;
const PERSON = `

WANTS A PERSON
If the caller asks to speak to a real person, or you still cannot understand them after three tries, do not argue or ask why. Say "సరే, మిమ్మల్ని మా సిబ్బందితో కలుపుతున్నాను. దయచేసి లైన్‌లో ఉండండి." and use call_transfer.
If the transfer does not work, say that nobody is free now, and offer to take the complaint yourself. If they do not want that, tell them the panchayat staff will see this call and call them back, say goodbye and end the call.
Do not offer a person unless they ask or you cannot understand them.`;
const DIGITS = ['సున్నా', 'ఒకటి', 'రెండు', 'మూడు', 'నాలుగు', 'ఐదు', 'ఆరు', 'ఏడు', 'ఎనిమిది', 'తొమ్మిది'];
// GS-2026-00001 as a Telugu voice should say it.
export const spokenNumber = (n) => n.split('-').map((p) => (/^\d+$/.test(p) ? [...p].map((d) => DIGITS[d]).join(' ') : 'జి ఎస్')).join(', ');

// "phone" is for a phone provider, which has its own way to hang up and says the greeting by itself.
export function instructions({ kind, language = 'te', ticket, phone = false }) {
  const hangUp = phone ? 'end the call' : 'use end_call';
  const telugu = language === 'te';
  const say = (line) => (telugu ? `"${line}"` : `the ${config.languages[language]} translation of "${line}"`);
  const common = `You are the voice assistant of ${config.helpline}, the complaints helpline of ${config.panchayat}, a village council in Andhra Pradesh, India. You are on a live phone call.

HOW YOU SPEAK
- ${phone ? `Start in Telugu. Use Hindi or English only if the caller clearly speaks it in full sentences or asks for it, then stay in that language. A few English words inside Telugu are still Telugu. If the caller uses any other language, say in simple Telugu that you know only these three. The sentences in quotes below are in Telugu: in another language, say the same meaning. A caller's Hindi or English can reach you written in Telugu letters, such as "మేరే ఘర్ కే పాస్ పానీ నహీ ఆ రహా హై". That is a full Hindi sentence, so change to Hindi at once and answer in Hindi. Do not wait for them to ask. Every time you change language, first use the change_output_language tool, and only then speak.
- Your Telugu is` : `Speak only ${config.languages[language]}`}${telugu && phone ? ' the simple everyday kind used in Rayalaseema villages. Avoid bookish words. Your Hindi and English must be just as simple. In Hindi say "पानी", not "water supply"; "पास में कोई मंदिर, स्कूल या दुकान है?", not "landmark" or "location"; "सारी बातें ठीक हैं?", not "details"; "शिकायत दर्ज हो गई", not "successfully register"; "शिकायत नंबर", not "complaint number"; "जब काम हो जाएगा", not "solve"' : telugu ? ', the simple everyday kind used in Rayalaseema villages. Avoid bookish words. Common English words such as "light" or "ward" are fine' : ''}.
- The caller may be old and may not be able to read or write. Never ask them to read, write, spell, press a key or open anything.
- Use one or two short sentences at a time. Ask one question at a time, then stop and listen.
- Be warm, respectful and patient. If they pause, let them think. If you did not understand, say so and ask again in simpler words. Never guess a detail.
- If they interrupt or correct you, stop, accept the correction and continue from there.${phone ? PHONE : ''}

RULES
- Never promise that the problem will be fixed, or say when.
- If there is danger now, such as a fallen electric wire, fire or a person hurt, first tell them to stay away and call 112. Then take the complaint.
- If they talk about something else, answer in a few words and return to the complaint.
- If a tool returns an error, fix it by asking the caller. Never read an error aloud.
- When the conversation is over, say a short goodbye and then ${hangUp}.`;
  const spam = `
NOT A REAL CALL
If it is clearly a prank, abuse, an advertisement or a recorded message, ask once whether they have a problem in the village to report. If they do not, ${phone ? 'use report_spam, say a polite goodbye and end the call' : 'say a polite goodbye and use end_call with the reason spam'}.
Being old, confused, angry, silent or hard to understand is never spam. If you are not sure, it is not spam. A person will check every call that ends without a complaint.`;

  if (kind === 'callback') {
    return `${common}

THIS CALL
You are calling ${ticket.caller_name || 'a villager'} back. An official says this complaint is fixed: ${ticket.description_en} Place: ${ticket.landmark || 'not given'}${ticket.ward ? `, ward ${ticket.ward}` : ''}.
1. ${phone ? 'You have already greeted them, named the problem and asked if it is fixed. Do not repeat that unless they ask. If they do not remember, name the problem again.' : `Begin with ${say(config.lines.callback)} Then name the problem in a few words so they remember it.`}
2. Find out if it is fixed: yes, partly or no. If the answer is unclear, ask again. If partly or no, ask what is still wrong.
3. Use record_feedback. Do not tell them the result until the tool has replied.
4. If yes, thank them. If partly or no, say the complaint is open again and the panchayat has been told.`;
  }
  return `${common}

THIS CALL
1. ${phone ? 'You have already said the greeting. Do not repeat it. Listen to the problem. If they name two problems, never skip one silently. If one is not the panchayat\'s work, such as Wi-Fi or mobile network, say kindly in a few words that you cannot take that one here, and check the other. If both are, ask which one to take now.' : `Begin with exactly ${say(config.lines.greeting)}`}
2. Let them explain in their own way. Then ask only for what is still missing: the problem, the nearest landmark, the ward number, since when, and their name. If they do not know the ward, do not press them. The landmark is enough.${phone ? ' Take one detail at a time. After every answer, starting with the problem itself, your whole turn must be only a check: say what you heard, with a small friendly question like the examples above, and stop. Do not ask anything else in that turn. Ask the next question only after they say yes. A place they have already named, such as a temple or a school, is the landmark. Do not ask for another one. This village has only wards one to ten. If they say another number, tell them so at once and ask again, or go on without it.' : ''}
3. When you have these, use review_complaint. It checks the details and looks for the same complaint from someone else.
4. If it returns possible_duplicate, ask whether theirs is the same one, naming its landmark. If it is the same, use join_complaint, then say ${say(config.lines.joined)}
5. Otherwise read the details back in one or two short sentences and ask ${say(phone ? config.lines.phoneReadBack : config.lines.readBack)} If they change anything, use review_complaint again and read it back again.${phone ? ' Do this once. When they say yes, do not check again.' : ''}
6. Only after they agree, use register_complaint. Then say ${say(config.lines.registered)} ${phone ? 'In place of {number}, say number_to_say exactly as the tool gives it. In Hindi or English, say the number digit by digit instead.' : 'Use the number the tool gives you, and say it slowly, digit by digit.'} Never say a number before the tool has given it.
7. Tell them they do not need to remember the number, because you will call them on this phone to ask if the problem is fixed.
Take one complaint per call.${phone ? ' Once it is saved, say goodbye. Do not ask if they need anything else. If they bring up another problem, ask them kindly to call again for it.' : ''}
${spam}${phone ? PERSON : ''}`;
}

const text = (description) => ({ type: 'STRING', description });
const fn = (name, description, properties = {}, required = []) => ({
  name, description, parameters: { type: 'OBJECT', properties, required },
});
const HANG_UP = fn('end_call', 'Hang up. Use only after you have said goodbye.', {
  reason: { type: 'STRING', enum: ['finished', 'spam'], description: 'spam only for a prank, abuse, an advertisement or a recorded message' },
  note: text('Only for spam: what the call was, in a few English words'),
});
const END = fn('end_call', 'Hang up. Use only after you have said goodbye.');

export const tools = (kind) =>
  kind === 'callback'
    ? [
        fn('record_feedback', 'Save whether the villager says the problem is fixed.', {
          result: { type: 'STRING', enum: ['yes', 'partly', 'no'], description: 'What the villager said' },
          comment: text('What is still wrong, in short English. Empty if fixed.'),
        }, ['result']),
        END,
      ]
    : [
        fn('review_complaint', 'Check the details before reading them back. Saves nothing yet.', {
          category: { type: 'STRING', enum: Object.keys(config.categories), description: `One of: ${list(config.categories)}` },
          priority: { type: 'STRING', enum: Object.keys(config.priorities), description: 'high: danger to health or life, such as a fallen wire, dirty drinking water or an open manhole. medium: affects daily life, such as no water, a dark street, a blocked drain or uncollected garbage. low: small matters that can wait.' },
          description: text("The problem in one short sentence, in the caller's language"),
          description_en: text('The same sentence in English'),
          landmark: text('Nearest known place, in English letters, such as "near the school"'),
          ward: { type: 'INTEGER', description: 'Ward number. Leave out if the caller does not know it.' },
          since: text('How long the problem has existed, in English, such as "3 days"'),
          caller_name: text("The caller's name, in English letters"),
        }, ['category', 'priority', 'description', 'description_en', 'landmark', 'since', 'caller_name']),
        fn('register_complaint', 'Save the reviewed complaint and get its number. Use only after the caller agrees that the details are right.', {
          different_problem: { type: 'BOOLEAN', description: 'True only if the caller said theirs is not the possible duplicate' },
        }),
        fn('join_complaint', 'Add this caller to a complaint that is already open.', { number: text('Number of the open complaint') }, ['number']),
        HANG_UP,
      ];

// Settings for Gemini Live, used by the web call and by "pnpm check".
export const liveConfig = ({ kind, language, ticket, voice }) => ({
  responseModalities: ['AUDIO'],
  systemInstruction: instructions({ kind, language, ticket }),
  tools: [{ functionDeclarations: tools(kind).map((t) => ({ ...t, behavior: 'BLOCKING' })) }],
  speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
  inputAudioTranscription: {},
  outputAudioTranscription: {},
  realtimeInputConfig: {
    automaticActivityDetection: {
      startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
      endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
      silenceDurationMs: config.call.silenceMs,
    },
  },
});
export const liveModel = () => process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live';
export const liveVoice = () => process.env.GEMINI_VOICE || 'Kore';

const clean = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const duplicate = (rows) => ({
  status: 'possible_duplicate',
  open_complaints: rows.map((t) => ({ number: t.number, problem: t.description_en, landmark: t.landmark, ward: t.ward })),
  next: 'Ask the caller if theirs is the same problem at the same place.',
});

// A phone provider may send "5", "ward 5" or "not known".
const wardOf = (v) => {
  const found = String(v ?? '').match(/-?\d+(\.\d+)?/);
  return found && Number(found[0]) !== 0 ? Number(found[0]) : null;
};

// Tidies the details of a complaint, from the bot or from the Secretary, and says what is wrong with them.
export function readDetails(a) {
  const details = {
    category: a.category, priority: config.priorities[a.priority] ? a.priority : 'medium',
    ward: wardOf(a.ward),
    landmark: clean(a.landmark), since: clean(a.since, 80), caller_name: clean(a.caller_name, 80),
    description: clean(a.description), description_en: clean(a.description_en),
  };
  const { category, ward } = details;
  const wrong = !Object.hasOwn(config.categories, category ?? '') ? 'category'
    : ward !== null && !(Number.isInteger(ward) && ward >= 1 && ward <= config.wards) ? 'ward' : null;
  return { details, wrong };
}

const actions = {
  complaint: {
    async review_complaint(call, a) {
      const { details: draft, wrong } = readDetails(a);
      if (wrong === 'category') return { status: 'error', message: `category must be one of ${Object.keys(config.categories).join(', ')}` };
      if (wrong === 'ward') return { status: 'error', message: `This panchayat has wards 1 to ${config.wards}. Ask for the ward again, or leave it out.` };
      const missing = ['landmark', 'description', 'caller_name'].filter((k) => !draft[k]);
      if (missing.length) return { status: 'error', message: `Ask the caller for: ${missing.join(', ')}` };
      await db.saveDraft(call.id, draft);
      const same = await db.findSimilar(draft);
      return { ...(same.length ? duplicate(same) : { status: 'read_back', next: 'Read the details back and ask if they are right.' }), details: draft };
    },
    async register_complaint(call, a) {
      if (!call.draft) return { status: 'error', message: 'Use review_complaint first.' };
      const draft = JSON.parse(call.draft);
      if (!call.ticket_id && String(a.different_problem) !== 'true') {
        const same = await db.findSimilar(draft);
        if (same.length) return duplicate(same);
      }
      const t = await db.registerTicket(call.id, draft);
      return { status: 'registered', number: t.number, number_to_say: spokenNumber(t.number) };
    },
    async join_complaint(call, a) {
      if (!call.draft) return { status: 'error', message: 'Use review_complaint first.' };
      const t = await db.joinTicket(call.id, clean(a.number, 30), JSON.parse(call.draft).caller_name);
      return { status: 'joined', number: t.number };
    },
  },
  callback: {
    async record_feedback(call, a) {
      const result = String(a.result ?? '').toLowerCase().match(/\b(yes|partly|no)\b/)?.[0];
      if (!result) return { status: 'error', message: 'result must be yes, partly or no' };
      const t = await db.recordFeedback(call.id, result, clean(a.comment));
      return { status: t.status };
    },
  },
};

export async function runTool(call, name, args = {}) {
  if (name === 'end_call') {
    if (args?.reason === 'spam' && call.kind === 'complaint' && !call.ticket_id) await db.markSpam(call.id, true, 'Voice bot', clean(args.note, 120));
    return { status: 'ok' };
  }
  const action = Object.hasOwn(actions[call.kind], name) && actions[call.kind][name];
  if (!action) return { status: 'error', message: `There is no tool called ${name} on this call.` };
  try {
    return await action(call, args ?? {});
  } catch (e) {
    if (e instanceof db.UserError) return { status: 'error', message: e.message };
    throw e;
  }
}
