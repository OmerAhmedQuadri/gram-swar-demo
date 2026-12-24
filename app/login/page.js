'use client';
import { useState } from 'react';
import { api } from '@/lib/voice.js';
import { config } from '@/gram.config.js';

export default function Login() {
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      await api('login', { passcode: new FormData(e.currentTarget).get('passcode') });
      window.location.href = new URLSearchParams(window.location.search).get('to') === 'call' ? '/call' : '/';
    } catch (err) { setError(err.message); }
  }
  return (
    <main className="login">
      <form onSubmit={submit}>
        <h1>{config.helpline}<span lang="te">{config.helplineTelugu}</span></h1>
        <label htmlFor="passcode">Demo passcode</label>
        <input id="passcode" name="passcode" type="password" autoComplete="current-password" required autoFocus />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">Sign in</button>
      </form>
    </main>
  );
}
