import { redirect } from 'next/navigation';
import { signedIn } from '@/lib/auth.js';
import { version } from '@/lib/version.js';
import Phone from '@/components/phone.js';

// Sign-in is checked on every visit.
export const dynamic = 'force-dynamic';

export default async function Page() {
  if (!(await signedIn())) redirect('/login?to=call');
  return <Phone version={version()} />;
}
