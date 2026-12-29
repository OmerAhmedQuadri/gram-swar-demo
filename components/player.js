'use client';
import { useState } from 'react';

// Browsers save recordings without their length, so the time bar does not work until the end has been found once.
export function Player({ url, type, play = false }) {
  const [ready, setReady] = useState(false);
  function findLength(e) {
    const a = e.currentTarget;
    const done = () => { setReady(true); if (play) a.play().catch(() => {}); };
    if (ready) return;
    if (a.duration !== Infinity) return done();
    a.ontimeupdate = () => { a.ontimeupdate = null; a.currentTime = 0; done(); };
    a.currentTime = 1e7;
  }
  return (
    <div className="recording">
      <audio controls src={url} onLoadedMetadata={findLength} />
      <a href={url} download={`gram-swar-call.${type.includes('wav') ? 'wav' : type.includes('mp4') ? 'm4a' : 'webm'}`}>Download recording</a>
    </div>
  );
}
