'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/voice.js';
import { config } from '@/gram.config.js';
import { Player } from './player.js';

const when = (d) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: config.timeZone }).format(new Date(d));
const place = (t) => [t.landmark, t.ward && `Ward ${t.ward}`].filter(Boolean).join(', ') || 'Place not given';
const Status = ({ s }) => <span className={`status ${s}`}>{config.statuses[s]}</span>;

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
  return <><button className="plain" disabled={state === 'loading'} onClick={listen}>{state === 'loading' ? 'Loading' : 'Listen to the call'}</button>{state === 'failed' && <p className="error" role="alert">The recording did not load. Try again.</p>}</>;
}

function CallRecord({ call: c, title }) {
  return (
    <details><summary>{title}</summary>
      <Recording call={c} />
      {c.transcript.length ? <ol className="lines">{c.transcript.map((l, i) => <li key={i} className={l.who}><b>{l.who === 'bot' ? 'Bot' : 'Caller'}</b><p>{l.text}</p></li>)}</ol> : <p className="hint">No words were saved for this call.</p>}
    </details>
  );
}
const kindOf = (c) => (c.kind === 'callback' ? 'Call back' : 'Complaint call');

function Calls({ onClose }) {
  const [calls, setCalls] = useState(null);
  const [error, setError] = useState('');
  const panel = useRef(null);
  useEffect(() => {
    const load = () => api('calls').then((r) => { setCalls(r.calls); setError(''); }).catch((e) => setError(e.message));
    panel.current?.focus(); load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);
  return (
    <aside className="panel" tabIndex={-1} ref={panel} aria-label="Calls" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <header><h2>Calls</h2><button className="quiet" onClick={onClose}>Close</button></header>
      <p className="hint">The latest 50 calls, including those that ended without a complaint.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {calls && !calls.length && <p>No calls yet.</p>}
      {calls?.map((c) => <CallRecord key={c.id} call={c} title={<>{kindOf(c)}, {when(c.started_at)}<span className="for">{c.number ?? 'No complaint saved'}{!c.ended_at && ', still on or cut off'}</span></>} />)}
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
  const open = ['registered', 'assigned', 'reopened'].includes(t.status) && !t.is_sample;

  return (
    <aside className="panel" tabIndex={-1} ref={panel} aria-label={`Complaint ${t.number}`} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <header><h2>{t.number}</h2><button className="quiet" onClick={onClose}>Close</button></header>
      <Status s={t.status} />
      <p className="lead">{t.description_en}</p>
      {t.description && t.description !== t.description_en && <p className="telugu">{t.description}</p>}
      <dl className="facts">
        <div><dt>Place</dt><dd>{place(t)}</dd></div>
        <div><dt>Category</dt><dd>{config.categories[t.category]}</dd></div>
        <div><dt>Priority</dt><dd>{config.priorities[t.priority]}</dd></div>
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
          <p>{t.callback_at ? 'The bot is calling the villager to check.' : 'The villager has not confirmed yet.'}</p>
          {!t.callback_at && <button className="primary" disabled={busy} onClick={() => act('callback', {})}>Call the villager</button>}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {t.photo && <figure className="proof"><img src={t.photo} alt="Finished work" /><figcaption>Photo of the finished work</figcaption></figure>}

      <h3>History</h3>
      <ol className="history">{t.history.map((h, i) => <li key={i}><time>{when(h.created_at)}</time><b>{config.statuses[h.status]}</b><p>{h.note}</p><span>{h.actor}</span></li>)}</ol>
      {t.calls.map((c) => <CallRecord key={c.id} call={c} title={`${kindOf(c)}, ${when(c.started_at)}`} />)}
    </aside>
  );
}

export default function Dashboard() {
  const [tickets, setTickets] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const [filter, setFilter] = useState({ status: '', ward: '', category: '' });
  const [alert, setAlert] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const known = useRef(null);

  const load = useCallback(async () => {
    try {
      const { tickets: list } = await api('tickets');
      setTickets(list); setError('');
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

  const all = tickets ?? [];
  const pending = all.filter((t) => t.status !== 'closed' && t.status !== 'resolved').length;
  const waiting = all.filter((t) => t.status === 'resolved').length;
  const closed = all.filter((t) => t.status === 'closed').length;
  const shown = useMemo(() => all.filter((t) => (!filter.status || t.status === filter.status) && (!filter.ward || String(t.ward) === filter.ward) && (!filter.category || t.category === filter.category)), [tickets, filter]);
  const byCategory = Object.entries(config.categories).map(([k, name]) => ({ name, n: all.filter((t) => t.category === k).length })).sort((a, b) => b.n - a.n);
  const byWard = Array.from({ length: config.wards }, (_, i) => ({ name: `Ward ${i + 1}`, n: all.filter((t) => t.ward === i + 1).length }));
  const current = all.find((t) => t.id === open);
  const pick = (k) => (e) => setFilter({ ...filter, [k]: e.target.value });

  return (
    <div className="desk">
      <header className="top">
        <h1>{config.helpline}<span>{config.panchayat}</span></h1>
        <nav>
          <button onClick={() => setOpen(open === 'calls' ? null : 'calls')} aria-pressed={open === 'calls'}>Calls</button>
          <a href="/call" target="_blank">Open the villager's phone</a>
          {confirming
            ? <span className="ask">Clear all demo complaints and recordings? <button onClick={async () => { await api('reset', {}).catch((e) => setError(e.message)); known.current = null; setOpen(null); setAlert(null); setConfirming(false); load(); }}>Clear</button><button onClick={() => setConfirming(false)}>Keep</button></span>
            : <button onClick={() => setConfirming(true)}>Start a new demo</button>}
        </nav>
      </header>

      {alert && <div className="alert" role="status"><p><b>Alert to the Panchayat Secretary</b> {alert.text}</p><button onClick={() => { setOpen(alert.id); setAlert(null); }}>Open</button><button onClick={() => setAlert(null)}>Dismiss</button></div>}
      {error && <p className="error wide" role="alert">{error}</p>}

      <div className={`body ${open ? 'with-panel' : ''}`}>
        <main>
          <dl className="counts">
            <div><dt>Total</dt><dd>{all.length}</dd></div><div><dt>Pending</dt><dd>{pending}</dd></div>
            <div><dt>Awaiting confirmation</dt><dd>{waiting}</dd></div><div><dt>Closed</dt><dd>{closed}</dd></div>
          </dl>
          <div className="filters">
            <label>Status<select value={filter.status} onChange={pick('status')}><option value="">All</option>{Object.entries(config.statuses).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Ward<select value={filter.ward} onChange={pick('ward')}><option value="">All</option>{byWard.map((w, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
            <label>Category<select value={filter.category} onChange={pick('category')}><option value="">All</option>{Object.entries(config.categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          </div>
          <ul className="register">
            {shown.map((t) => (
              <li key={t.id} className={`${t.is_sample ? 'sample' : ''} ${open === t.id ? 'current' : ''}`}>
                <button onClick={() => setOpen(t.id)} aria-current={open === t.id}>
                  <span className="no">{t.number}<time>{when(t.created_at)}</time></span>
                  <span className="what"><b>{t.description_en}</b><span>{place(t)}. {config.categories[t.category]}.{t.affected > 1 && <strong> {t.affected} citizens affected.</strong>}</span></span>
                  <Status s={t.status} />
                </button>
              </li>
            ))}
          </ul>
          {tickets && !shown.length && <p className="hint">No complaints match. Change the filters to see more.</p>}
        </main>
        {open === 'calls' ? <Calls onClose={() => setOpen(null)} /> : open ? <Ticket id={open} stamp={`${current?.updated_at} ${current?.callback_at} ${current?.call_updates}`} onClose={() => setOpen(null)} onChange={load} />
          : <aside className="charts"><Bars title="Complaints by category" rows={byCategory} /><Bars title="Complaints by ward" rows={byWard} /><p className="hint">Includes made-up sample complaints.</p></aside>}
      </div>
    </div>
  );
}
