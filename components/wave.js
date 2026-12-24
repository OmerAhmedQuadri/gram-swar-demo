'use client';
import { useEffect, useState } from 'react';

const BARS = 29;
const FLAT = Array.from({ length: BARS }, () => ({ level: 0, who: '' }));

// The last few seconds of the call as sound bars: white for the caller, yellow for the bot. If the caller's bars stay flat, the microphone is not picking them up.
export function Wave({ live, levels }) {
  const [bars, setBars] = useState(FLAT);
  useEffect(() => {
    if (!live) { setBars(FLAT); return; }
    const t = setInterval(() => {
      const { caller = 0, bot = 0 } = levels() ?? {};
      setBars((b) => [...b.slice(1), { level: Math.min(1, Math.max(caller, bot) * 5), who: bot > caller ? 'bot' : 'caller' }]);
    }, 90);
    return () => clearInterval(t);
  }, [live, levels]);
  return <div className="wave" aria-hidden="true">{bars.map((b, i) => <i key={i} className={b.who} style={{ height: `${Math.max(9, b.level * 100)}%` }} />)}</div>;
}
