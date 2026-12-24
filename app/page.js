import { redirect } from 'next/navigation';
import { signedIn } from '@/lib/auth.js';
import { version } from '@/lib/version.js';
import Dashboard from '@/components/dashboard.js';

// Sign-in is checked on every visit.
export const dynamic = 'force-dynamic';

export default async function Page() {
  if (!(await signedIn())) redirect('/login');
  return <Dashboard version={version()} />;
}
