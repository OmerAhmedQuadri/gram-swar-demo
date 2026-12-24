// Checks the database link in .env.local. Changes nothing and never prints the password. Run with: pnpm check:db
import postgres from 'postgres';

const fail = (why) => { console.log(`Not working: ${why}`); process.exit(1); };
const link = process.env.DATABASE_URL?.trim();
if (!link) fail('DATABASE_URL is empty in .env.local.');
if (/[[\]]/.test(link)) fail('Replace [YOUR-PASSWORD] with your password, and remove the square brackets too.');

let url;
try { url = new URL(link); } catch { fail('The link is not complete, or the password has a symbol in it. Use a password with only letters and numbers.'); }
if (/^db\..*\.supabase\.co$/.test(url.hostname)) fail('This is the "Direct connection" link. Copy the "Session pooler" one.');
console.log(`Connecting to ${url.hostname}, port ${url.port || 5432}`);

const onThisComputer = ['localhost', '127.0.0.1'].includes(url.hostname);
const sql = postgres(link, { ssl: onThisComputer ? false : 'require', prepare: false, max: 1, connect_timeout: 15, onnotice() {} });
try {
  const [{ tables }] = await sql.unsafe(`select count(*)::int as tables from information_schema.tables
    where table_schema = 'public' and table_name in ('tickets', 'calls', 'affected', 'history', 'counters')`);
  console.log(`Connected. ${tables === 5 ? "The app's tables are there." : 'The app will create its tables when you first open it.'}`);
} catch (e) {
  await sql.end({ timeout: 1 });
  fail(/password/i.test(e.message) ? 'The database password is wrong. You can reset it in Supabase under Database > Settings.' : e.message || e.code);
}
await sql.end({ timeout: 1 });
