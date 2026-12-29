'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/voice.js';
import { config } from '@/gram.config.js';
import { Icon } from './icon.js';
import { Player } from './player.js';

const when = (d) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: config.timeZone }).format(new Date(d));
const place = (t) => [t.landmark, t.ward && `Ward ${t.ward}`].filter(Boolean).join(', ') || 'Place not given';
const Status = ({ s, short }) => <span className={`status ${s}`}>{short && s === 'resolved' ? 'Awaiting confirmation' : config.statuses[s]}</span>;
const OPEN = ['registered', 'assigned', 'reopened'];

// How far a complaint has come. One that is opened again goes back to the start.
function Steps({ s }) {
  const names = ['Registered', 'Assigned', 'Fixed', 'Confirmed'];
  const at = { registered: 0, reopened: 0, assigned: 1, resolved: 2, closed: 3 }[s];
  return <ol className="steps">{names.map((n, i) => <li key={n} className={i <= at ? 'done' : ''} aria-current={i === at ? 'step' : undefined}>{n}</li>)}</ol>;
}

function Bars({ title, rows }) {
  const top = Math.max(1, ...rows.map((r) => r.n));
  return (
    <figure className="bars">
      <figcaption>{title}</figcaption>
      <ul>{rows.map((r) => <li key={r.name}><span>{r.name}</span><i><b style={{ width: `${(r.n / top) * 100}%` }} /></i><em>{r.n}</em></li>)}</ul>
    </figure>
  );
}

// Photos from a phone are large, so shrink them before sending.
async function shrink(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('That file is not a photo this browser can open.'); });
  const k = Math.min(1, 1200 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

function Recording({ call }) {
  const [audio, setAudio] = useState(null);
  const [state, setState] = useState('');
  useEffect(() => () => { if (audio) URL.revokeObjectURL(audio.url); }, [audio]);
  if (!call.recorded) return <p className="hint">No recording was saved for this call.</p>;
  if (audio) return <Player {...audio} play />;
  async function listen() {
    setState('loading');
    try {
      const r = await fetch(`/api/calls/${call.id}/recording`);
      if (!r.ok) throw new Error();
      const blob = await r.blob();
      setAudio({ url: URL.createObjectURL(blob), type: blob.type });
    } catch { setState('failed'); }
  }
  return <><button className="plain listen" disabled={state === 'loading'} onClick={listen}><Icon name="play" />{state === 'loading' ? 'Loading' : 'Listen to the call'}</button>{state === 'failed' && <p className="error" role="alert">The recording did not load. Try again.</p>}</>;
}

const CALL_STATE = { to_call_back: 'No complaint saved. Needs a call back', spam: 'Spam', called_back: 'No complaint saved. Called back', on_call: 'On the call now' };

// Turns a call into a complaint. Starts from what the bot collected, and every detail can be changed.
function RegisterForm({ call: c, onCancel, onRegistered }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [same, setSame] = useState(null);
  const form = useRef(null);
  const d = c.draft ?? {};
  async function send(choice) {
    setBusy(true); setError('');
    try {
      const r = await api(`calls/${c.id}/register`, { ...Object.fromEntries(new FormData(form.current)), ...choice });
      if (r.same) setSame(r.same); else return onRegistered(r);
    } catch (e) { setError(e.message); }
    setBusy(false);
  }
  const f = (name) => ({ id: `${name}-${c.id}`, name });
  return (
    <form className="action fields" ref={form} onChange={() => setSame(null)} onSubmit={(e) => { e.preventDefault(); send(); }}>
      <label>Problem<textarea {...f('description_en')} rows={2} required maxLength={300} defaultValue={d.description_en} autoFocus /></label>
      <label>In the caller's language (optional)<textarea {...f('description')} rows={2} maxLength={300} defaultValue={d.description === d.description_en ? '' : d.description} /></label>
      <div className="two">
        <label>Category<select {...f('category')} required defaultValue={d.category ?? ''}><option value="" disabled>Choose</option>{Object.entries(config.categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Priority<select {...f('priority')} defaultValue={d.priority ?? 'medium'}>{Object.entries(config.priorities).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      </div>
      <label>Place<input {...f('landmark')} required maxLength={300} defaultValue={d.landmark} /></label>
      <div className="two">
        <label>Ward<select {...f('ward')} defaultValue={d.ward ?? ''}><option value="">Not known</option>{Array.from({ length: config.wards }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
        <label>Since<input {...f('since')} maxLength={80} defaultValue={d.since} /></label>
      </div>
      <label>Caller's name<input {...f('caller_name')} maxLength={80} defaultValue={d.caller_name} /></label>
      {same && (
        <div className="same" role="alert"><b>Is it one of these open complaints?</b>
          {same.map((t) => <p key={t.id}>{t.number}: {t.description_en} ({place(t)}) <button type="button" className="quiet" disabled={busy} onClick={() => send({ same_as: t.number })}>Add this caller to it</button></p>)}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        {same ? <button type="button" className="primary" disabled={busy} onClick={() => send({ new_problem: true })}>No, register as new</button> : <button className="primary" disabled={busy}>Register complaint</button>}
        <button type="button" className="plain" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

// What the Secretary sees and can do when a call ended without a complaint.
function FollowUp({ call: c, onChange, onRegistered }) {
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function act(path, body) {
    setBusy(true); setError('');
    try { await api(`calls/${c.id}/${path}`, body); await onChange(); } catch (e) { setError(e.message); }
    setBusy(false);
  }
  const d = c.draft;
  if (registering) return <RegisterForm call={c} onCancel={() => setRegistering(false)} onRegistered={onRegistered} />;
  return (
    <>
      <dl className="facts">
        <div><dt>Caller's number</dt><dd>{!c.caller_number ? 'Not saved' : c.channel === 'phone' ? <a href={`tel:${c.caller_number}`}>{c.caller_number}</a> : `${c.caller_number} (demo number)`}</dd></div>
        {d && <><div><dt>Caller</dt><dd>{d.caller_name}</dd></div><div><dt>Problem</dt><dd>{d.description_en}</dd></div><div><dt>Place</dt><dd>{place(d)}</dd></div></>}
        {c.state === 'spam' && <div><dt>Marked as spam by</dt><dd>{c.spam_by}{c.spam_note && `: ${c.spam_note}`}</dd></div>}
        {c.state !== 'spam' && c.spam_by && <div><dt>Marked as not spam by</dt><dd>{c.spam_by}</dd></div>}
        {c.called_back_at && <div><dt>Called back</dt><dd>{when(c.called_back_at)}: {c.called_back_note}</dd></div>}
      </dl>
      {c.state !== 'on_call' && <button className="primary" onClick={() => setRegistering(true)}>{c.state === 'spam' ? 'Not spam, register complaint' : 'Register complaint'}</button>}
      {c.state === 'spam' && <button className="plain" disabled={busy} onClick={() => act('spam', { spam: false })}>Not spam</button>}
      {c.state === 'to_call_back' && (
        <form className="action" onSubmit={(e) => { e.preventDefault(); act('called-back', { note: new FormData(e.currentTarget).get('note') }); }}>
          <label htmlFor={`note-${c.id}`}>Already called them? Write what they said</label>
          <input id={`note-${c.id}`} name="note" required maxLength={300} />
          <div className="row"><button className="plain" disabled={busy}>Mark as called back</button><button type="button" className="plain" disabled={busy} onClick={() => act('spam', { spam: true })}>Mark as spam</button></div>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

function Lines({ call: c }) {
  if (!c.transcript.length) return <p className="hint">No words were saved for this call.</p>;
  return <ol className="lines">{c.transcript.map((l, i) => <li key={i} className={l.who}><b>{l.who === 'bot' ? 'Bot' : 'Caller'}</b><p>{l.text}</p></li>)}</ol>;
}

function CallRecord({ call: c, title, onChange, onRegistered }) {
  return (
    <details><summary>{title}</summary>
      {c.state !== 'complaint' && <FollowUp call={c} onChange={onChange} onRegistered={onRegistered} />}
      <Recording call={c} />
      <Lines call={c} />
    </details>
  );
}
const kindOf = (c) => (c.kind === 'callback' ? 'Call back' : 'Complaint call');

const VIEWS = { all: 'All', to_call_back: 'To call back', spam: 'Spam' };
function Calls({ onClose, onChange, onRegistered }) {
  const [view, setView] = useState('all');
  const [calls, setCalls] = useState(null);
  const [error, setError] = useState('');
  const panel = useRef(null);
  const shown = useRef(view);
  const load = useCallback(async () => {
    try {
      const r = await api(`calls/${view}`);
      if (shown.current === view) { setCalls(r.calls); setError(''); }
    } catch (e) { setError(e.message); }
  }, [view]);
  useEffect(() => { panel.current?.focus(); }, []);
  useEffect(() => { shown.current = view; load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, [load, view]);
  return (
    <aside className="panel" tabIndex={-1} ref={panel} aria-label="Calls" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <header><h2>Calls</h2><button className="quiet" onClick={onClose}>Close</button></header>
      <div className="views" role="group" aria-label="Show">{Object.entries(VIEWS).map(([k, name]) => <button key={k} aria-pressed={view === k} onClick={() => { setCalls(null); setView(k); }}>{name}</button>)}</div>
      {error && <p className="error" role="alert">{error}</p>}
      {calls && !calls.length && <p className="hint">{{ all: 'No calls yet.', to_call_back: 'Nobody is waiting for a call back.', spam: 'No spam calls.' }[view]}</p>}
      {calls?.map((c) => <CallRecord key={c.id} call={c} onRegistered={onRegistered} onChange={() => Promise.all([load(), onChange()])} title={<>{kindOf(c)}, {when(c.started_at)}<span className={`for ${c.state}`}>{c.number ?? CALL_STATE[c.state]}{!c.recorded && c.state !== 'on_call' && <i>. No recording</i>}</span></>} />)}
    </aside>
  );
}

function Ticket({ id, stamp, onClose, onChange }) {
  const [t, setT] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState('');
  const panel = useRef(null);
  const load = useCallback(() => api(`tickets/${id}`).then(setT).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load, stamp]);
  useEffect(() => { panel.current?.focus(); setPhoto(''); setError(''); }, [id]);

  async function act(path, body) {
    setBusy(true); setError('');
    try { await api(`tickets/${id}/${path}`, body); await load(); onChange(); } catch (e) { setError(e.message); }
    setBusy(false);
  }
  if (!t) return <aside className="panel" tabIndex={-1} ref={panel}>{error && <p className="error">{error}</p>}</aside>;
  const open = OPEN.includes(t.status) && !t.is_sample;

  return (
    <aside className="panel" tabIndex={-1} ref={panel} aria-label={`Complaint ${t.number}`} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <header><h2>{t.number}</h2><button className="quiet" onClick={onClose}>Close</button></header>
      <Status s={t.status} />
      <Steps s={t.status} />
      <p className="lead">{t.description_en}</p>
      {t.description && t.description !== t.description_en && <p className="telugu">{t.description}</p>}
      <dl className="facts">
        <div><dt>Place</dt><dd>{place(t)}</dd></div>
        <div><dt>Category</dt><dd>{config.categories[t.category]}</dd></div>
        <div><dt>Priority</dt><dd className={t.priority}>{config.priorities[t.priority]}</dd></div>
        {t.since && <div><dt>Since</dt><dd>{t.since}</dd></div>}
        <div><dt>Affected citizens</dt><dd>{t.affected}{t.people.length > 0 && ` (${t.people.map((p) => p.name || 'Name not given').join(', ')})`}</dd></div>
        <div><dt>Assigned to</dt><dd>{t.assignee ?? 'Nobody yet'}</dd></div>
      </dl>

      {open && (
        <form className="action" key={`${t.id}-${t.status}-${t.assignee}`} onSubmit={(e) => { e.preventDefault(); act('assign', { assignee: new FormData(e.currentTarget).get('assignee') }); }}>
          <label htmlFor="assignee">{t.status === 'assigned' ? 'Change official' : 'Assign to'}</label>
          <div className="row">
            <select id="assignee" name="assignee" defaultValue={t.assignee ?? ''} required><option value="" disabled>Choose an official</option>{config.officials.map((o) => <option key={o}>{o}</option>)}</select>
            <button className={t.status === 'assigned' ? 'plain' : 'primary'} disabled={busy}>Assign</button>
          </div>
        </form>
      )}
      {t.status === 'assigned' && !t.is_sample && (
        <form className="action" onSubmit={(e) => { e.preventDefault(); act('resolve', { photo }); }}>
          <label htmlFor="photo">Photo of the finished work</label>
          <input id="photo" type="file" accept="image/*" onChange={async (e) => { setError(''); try { setPhoto(e.target.files[0] ? await shrink(e.target.files[0]) : ''); } catch (x) { setPhoto(''); setError(x.message); } }} />
          {photo && <img src={photo} alt="Chosen photo" />}
          <button className="primary" disabled={busy || !photo}>Mark as fixed</button>
        </form>
      )}
      {t.status === 'resolved' && !t.is_sample && (
        <div className="action">
          <p>{t.calling ? 'The bot is calling the villager to check.' : 'The villager has not confirmed yet.'}</p>
          {!t.calling && <button className="primary" disabled={busy} onClick={() => act('callback', {})}>Call the villager</button>}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {t.photo && <figure className="proof"><img src={t.photo} alt="Finished work" /><figcaption>Photo of the finished work</figcaption></figure>}

      {t.calls.length > 0 && <h3>Call recordings</h3>}
      {t.calls.map((c) => (
        <div className="rec" key={c.id}>
          <p><b>{kindOf(c)}</b><time>{when(c.started_at)}</time></p>
          <Recording call={c} />
          <details><summary>Read the conversation</summary><Lines call={c} /></details>
        </div>
      ))}

      <h3>History</h3>
      <ol className="history">{t.history.map((h, i) => <li key={i} className={h.status}><time>{when(h.created_at)}</time><b>{config.statuses[h.status]}</b><p>{h.note}</p><span>{h.actor}</span></li>)}</ol>
    </aside>
  );
}

export default function Dashboard({ version }) {
  const [tickets, setTickets] = useState(null);
  const [error, setError] = useState('');
  const [toCallBack, setToCallBack] = useState(0);
  const [open, setOpen] = useState(null);
  const [filter, setFilter] = useState({ status: '', ward: '', category: '' });
  const [alert, setAlert] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const known = useRef(null);
  const busy = useRef(false);
  busy.current = Boolean(open);

  const load = useCallback(async () => {
    try {
      const { tickets: list, toCallBack: n, version: running } = await api('tickets');
      if (running !== version && !busy.current) return window.location.reload(); // the app was updated
      setTickets(list); setToCallBack(n); setError('');
      const real = list.filter((t) => !t.is_sample);
      if (known.current) {
        const fresh = real.find((t) => !known.current.has(t.id));
        const more = real.find((t) => known.current.has(t.id) && t.affected > known.current.get(t.id));
        if (fresh) setAlert({ id: fresh.id, text: `New complaint ${fresh.number}: ${fresh.description_en}` });
        else if (more) setAlert({ id: more.id, text: `${more.number} now affects ${more.affected} citizens` });
      }
      known.current = new Map(real.map((t) => [t.id, t.affected]));
    } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 2000); return () => clearInterval(t); }, [load]);

  // Opens the complaint the Secretary has just registered, without an alert about their own work.
  function registered(t) {
    known.current?.set(t.id, (known.current.get(t.id) ?? 0) + 1);
    setOpen(t.id); load();
  }

  const all = tickets ?? [];
  const inStatus = (t, s) => !s || t.status === s || (s === 'pending' && OPEN.includes(t.status));
  const counts = { '': 'Total', pending: 'Pending', resolved: 'Awaiting confirmation', closed: 'Closed' };
  const shown = useMemo(() => all.filter((t) => inStatus(t, filter.status) && (!filter.ward || String(t.ward ?? 'none') === filter.ward) && (!filter.category || t.category === filter.category)), [tickets, filter]);
  const byCategory = Object.entries(config.categories).map(([k, name]) => ({ name, n: all.filter((t) => t.category === k).length })).sort((a, b) => b.n - a.n);
  const byWard = Array.from({ length: config.wards }, (_, i) => ({ name: `Ward ${i + 1}`, n: all.filter((t) => t.ward === i + 1).length }));
  const noWard = { name: 'Others (no ward)', n: all.filter((t) => !t.ward).length };
  const current = all.find((t) => t.id === open);
  const real = shown.filter((t) => !t.is_sample), samples = shown.filter((t) => t.is_sample);
  const pick = (k) => (e) => setFilter({ ...filter, [k]: e.target.value });

  return (
    <div className="desk">
      <header className="top">
        <h1>{config.helpline} <b lang="te">{config.helplineTelugu}</b><span>{config.panchayat}</span></h1>
        <nav>
          <button onClick={() => setOpen(open === 'calls' ? null : 'calls')} aria-pressed={open === 'calls'}>Calls{toCallBack > 0 && <em>{toCallBack} to call back</em>}</button>
          {confirming
            ? <span className="ask">Clear all demo complaints and recordings? <button onClick={async () => { await api('reset', {}).catch((e) => setError(e.message)); known.current = null; setOpen(null); setAlert(null); setConfirming(false); load(); }}>Clear</button><button onClick={() => setConfirming(false)}>Keep</button></span>
            : <button onClick={() => setConfirming(true)}>Start a new demo</button>}
          {config.phoneNumber ? <a className="go" href={`tel:${config.phoneNumber.replace(/\s/g, '')}`}><Icon name="call" />Helpline {config.phoneNumber}</a> : <a className="go" href="/call" target="_blank"><Icon name="call" />Open the villager's phone</a>}
        </nav>
      </header>

      {alert && <div className="alert" role="status"><p><b>Alert to the Panchayat Secretary</b> {alert.text}</p><button onClick={() => { setOpen(alert.id); setAlert(null); }}>Open</button><button onClick={() => setAlert(null)}>Dismiss</button></div>}
      {error && <p className="error wide" role="alert">{error}</p>}

      <div className={`body ${open ? 'with-panel' : ''}`}>
        <main>
          <div className="counts" role="group" aria-label="Show complaints by progress">
            {Object.entries(counts).map(([k, name]) => <button key={k} aria-pressed={filter.status === k} onClick={() => setFilter({ ...filter, status: k })}><b>{tickets ? all.filter((t) => inStatus(t, k)).length : '–'}</b>{name}</button>)}
          </div>
          <div className="filters">
            <label>Status<select value={filter.status} onChange={pick('status')}><option value="">All</option><option value="pending">All pending</option>{Object.entries(config.statuses).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Ward<select value={filter.ward} onChange={pick('ward')}><option value="">All</option>{byWard.map((w, i) => <option key={i} value={i + 1}>{i + 1}</option>)}<option value="none">Others (no ward)</option></select></label>
            <label>Category<select value={filter.category} onChange={pick('category')}><option value="">All</option>{Object.entries(config.categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          </div>
          {[['', real], ['Made-up samples, so the charts are not empty', samples]].map(([title, list]) => list.length > 0 && (
            <section key={title}>
              {title && <h2 className="group">{title}</h2>}
              <ul className="register">
                {list.map((t) => (
                  <li key={t.id} className={`${t.is_sample ? 'sample' : ''} ${open === t.id ? 'current' : ''}`}>
                    <button onClick={() => setOpen(t.id)} aria-current={open === t.id}>
                      <Icon name={t.category} />
                      <span className="what"><b>{t.description_en}</b><span>{place(t)}. {config.categories[t.category]}.{t.affected > 1 && <strong> {t.affected} citizens affected.</strong>}</span></span>
                      <span className="no">{t.number}<time>{when(t.created_at)}</time></span>
                      <span className="where"><Status s={t.status} short />{t.priority === 'high' && t.status !== 'closed' && <em className="high">High priority</em>}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {tickets && !shown.length && <p className="hint">No complaints match. Change the filters to see more.</p>}
        </main>
        {open === 'calls' ? <Calls onClose={() => setOpen(null)} onChange={load} onRegistered={registered} /> : open ? <Ticket id={open} stamp={`${current?.updated_at} ${current?.calling} ${current?.call_updates}`} onClose={() => setOpen(null)} onChange={load} />
          : <aside className="charts"><Bars title="Complaints by category" rows={byCategory} /><Bars title="Complaints by ward" rows={[...byWard, noWard]} /><p className="hint">Includes made-up sample complaints.</p></aside>}
      </div>
    </div>
  );
}
