import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';

export const COOKIE = 'gram_login';
const hash = (v) => createHmac('sha256', 'gram-swar').update(v).digest();
export const same = (a, b) => Boolean(a && b) && timingSafeEqual(hash(a), hash(b));
export const ticketFor = (passcode) => createHmac('sha256', passcode).update('signed-in').digest('hex');

// On your own computer the passcode is optional. Online it is required.
export const setupProblem = () =>
  process.env.NODE_ENV === 'production' && !process.env.DEMO_PASSCODE ? 'Set DEMO_PASSCODE before putting the demo online.' : null;

export async function signedIn() {
  const passcode = process.env.DEMO_PASSCODE;
  if (!passcode) return !setupProblem();
  return same((await cookies()).get(COOKIE)?.value, ticketFor(passcode));
}
