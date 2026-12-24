'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, startCall } from '@/lib/voice.js';
import { config } from '@/gram.config.js';
import { Icon } from './icon.js';
import { Player } from './player.js';
import { Wave } from './wave.js';

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// A plain two-tone ring, so no sound file is needed.
function ring() {
  const ctx = new AudioContext();
  const gain = ctx.createGain();
  gain.gain.value = 0;
  gain.connect(ctx.destination);
  for (const f of [400, 450]) { const o = ctx.createOscillator(); o.frequency.value = f; o.connect(gain); o.start(); }
  for (let t = 0; t < 60; t += 3) for (const d of [0, 0.6]) {
    gain.gain.setValueAtTime(0.12, ctx.currentTime + t + d);
    gain.gain.setValueAtTime(0, ctx.currentTime + t + d + 0.4);
  }
  return () => ctx.close();
}

const Round = ({ icon, look, children, ...rest }) => <button className={`big ${look}`} {...rest}><i><Icon name={icon} /></i>{children}</button>;

export default function Phone({ version }) {
  const [state, setState] = useState('idle'); // idle, ringing, connecting, live, ended
  const [language, setLanguage] = useState('te');
  const [incoming, setIncoming] = useState(null);
  const [lines, setLines] = useState([]);
  const [details, setDetails] = useState(null);
  const [result, setResult] = useState(null);
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [problem, setProblem] = useState('');
  const [recording, setRecording] = useState(null);
  const [saved, setSaved] = useState(''); // '', saving, saved, failed
  const call = useRef(null);
  const foot = useRef(null);

  // Wait for a call back from the helpline.
  useEffect(() => {
    if (state !== 'idle' && state !== 'ended') return;
    const t = setInterval(async () => {
      const { ticket, version: running } = await api('callback').catch(() => ({}));
      // A page from before an update would miss newer features, such as saving recordings.
      if (running && running !== version && saved !== 'saving' && saved !== 'failed') return window.location.reload();
      if (ticket) { setIncoming(ticket); setState('ringing'); }
    }, 2000);
    return () => clearInterval(t);
  }, [state, saved, version]);
  const levels = useCallback(() => call.current?.levels?.(), []);
  useEffect(() => (state === 'ringing' ? ring() : undefined), [state]);
  useEffect(() => {
    if (state !== 'live') return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [state]);
  useEffect(() => { foot.current?.scrollIntoView({ block: 'nearest' }); }, [lines, result]);
  useEffect(() => () => call.current?.hangUp(), []);

  async function begin(kind, ticket) {
    setState('connecting'); setLines([]); setDetails(null); setResult(null); setProblem(''); setSeconds(0); setMuted(false);
    if (recording) URL.revokeObjectURL(recording.url);
    setRecording(null); setSaved('');
    call.current = await startCall({
      kind, ticket, language,
      on: {
        live: () => setState('live'),
        lines: setLines,
        speaking: setSpeaking,
        tool(name, r) {
          if (r.details) setDetails(r.details);
          if (['registered', 'joined', 'closed', 'reopened'].includes(r.status)) setResult(r);
        },
        recording: (blob) => setRecording({ url: URL.createObjectURL(blob), type: blob.type }),
        saved: setSaved,
        end(message) { setProblem(message ?? ''); setSpeaking(false); setState('ended'); call.current = null; },
      },
    });
  }
  const hangUp = () => call.current?.hangUp();
  async function decline() { await api(`callback/${incoming.id}/decline`, {}).catch(() => {}); setState('idle'); }

  const status = {
    idle: 'Ready to call', ringing: 'Incoming call', connecting: 'Calling', ended: 'Call ended',
    live: speaking ? 'Speaking' : muted ? 'Muted' : 'Listening',
  }[state];
  const outcome = result && {
    registered: `Complaint ${result.number} registered`, joined: `Added to complaint ${result.number}`,
    closed: 'Confirmed as fixed. Complaint closed', reopened: 'Not fixed. Complaint opened again',
  }[result.status];

  return (
    <main className="call">
      <section className={`handset ${state}`} aria-label="Villager's phone">
        <p className="who"><b lang="te">{config.helplineTelugu}</b>{config.helpline}<span>{config.panchayat}</span></p>
        <div className={`voice ${speaking ? 'on' : ''}`}><span><Icon name="helpline" /></span><Wave live={state === 'live'} levels={levels} /></div>
        <p className="state" role="status">{status}{state === 'live' && <span>{clock(seconds)}</span>}</p>

        {(state === 'idle' || state === 'ended') && (
          <>
            <Round icon="call" look="green" onClick={() => begin('complaint')}>{state === 'ended' ? 'Call again' : 'Call'}</Round>
            <label className="lang">Language
              <select value={language} onChange={(e) => setLanguage(e.target.value)}>
                {Object.entries(config.languages).map(([k, v]) => <option key={k} value={k}>{v}{k === 'te' ? '' : ' (testing)'}</option>)}
              </select>
            </label>
            <p className="note">Calls are recorded so the team can review them.</p>
          </>
        )}
        {state === 'ringing' && <div className="pair"><Round icon="hangup" look="red" onClick={decline}>Decline</Round><Round icon="call" look="green" onClick={() => begin('callback', incoming.id)}>Answer</Round></div>}
        {state === 'live' && <div className="pair"><Round icon={muted ? 'muted' : 'mic'} look="calm" aria-pressed={muted} onClick={() => { call.current?.mute(!muted); setMuted(!muted); }}>{muted ? 'Unmute' : 'Mute'}</Round><Round icon="hangup" look="red" onClick={hangUp}>Hang up</Round></div>}
        {state === 'connecting' && <Round icon="call" look="calm" disabled>Connecting</Round>}
      </section>

      <section className="talk" aria-label="Conversation">
        <h1>Conversation</h1>
        {problem && <p className="error" role="alert">{problem}</p>}
        {!lines.length && !problem && (state === 'connecting' ? <p className="hint">Connecting the call.</p> : (
          <ol className="how">
            <li>Press Call and allow the microphone. Use earphones, so the bot does not hear itself.</li>
            <li>Wait for the greeting, then say the problem in your own words.</li>
            <li>Answer the bot's questions. It reads the complaint back before saving it.</li>
          </ol>
        ))}
        <ol className="lines">
          {lines.map((l, i) => <li key={i} className={l.who}><b>{l.who === 'bot' ? 'Bot' : 'Caller'}</b><p>{l.text}</p></li>)}
        </ol>
        {(details || outcome) && (
          <div className="slip">
            {outcome ? <p className={`outcome ${result.status}`}><Icon name={result.status === 'reopened' ? 'other' : 'done'} />{outcome}</p> : <h2>Details so far</h2>}
            {details && (
              <dl className="summary">
                <div><dt>Problem</dt><dd>{details.description}{details.description_en !== details.description && <span>{details.description_en}</span>}</dd></div>
                <div><dt>Place</dt><dd>{details.landmark}{details.ward ? `, ward ${details.ward}` : ''}</dd></div>
                <div><dt>Since</dt><dd>{details.since || 'Not given'}</dd></div>
                <div><dt>Caller</dt><dd>{details.caller_name}</dd></div>
                <div><dt>Category</dt><dd className="cat"><Icon name={details.category} />{config.categories[details.category]}</dd></div>
              </dl>
            )}
          </div>
        )}
        {recording && <Player key={recording.url} {...recording} />}
        {saved === 'saving' && <p className="hint" role="status">Saving the recording. Keep this page open.</p>}
        {saved === 'saved' && <p className="hint" role="status">Recording saved. The office can hear it on the dashboard.</p>}
        {saved === 'failed' && <p className="error" role="alert">This recording did not reach the dashboard. Download it here before you leave the page.</p>}
        <div ref={foot} />
      </section>
    </main>
  );
}
