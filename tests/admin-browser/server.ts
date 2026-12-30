import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { getTestDatabaseUrl, resetTestDatabase } from '../../scripts/test-db-reset';
import { closeTestPool } from '../integration/test-db';
import { seed } from './seed';
import { capture } from '../fixtures/kiln-club';

const database = new URL(getTestDatabaseUrl());
if (
  !database.username ||
  !database.password ||
  !database.port ||
  database.hostname !== '127.0.0.1' ||
  database.pathname !== '/campfit_audit_test' ||
  !['postgres:', 'postgresql:'].includes(database.protocol) ||
  [...database.searchParams.keys()].some((key) => key !== 'sslmode')
) {
  throw new Error('Use a disposable campfit_audit_test database on 127.0.0.1.');
}
const host = '127.0.0.1';
const port = 3198;
const authPort = 54349;
const origin = `http://${host}:${port}`;
const users = ['admin', 'moderator', 'parent'].map((id) => ({
  id,
  email: id + '@campfit.test',
  role: 'authenticated',
  aud: 'authenticated',
  app_metadata: { provider: 'email' },
  user_metadata: {},
  created_at: new Date().toISOString(),
  email_confirmed_at: new Date().toISOString(),
}));
const confirmations = new Map<string, (typeof users)[number]>();
const sessions = new Map<string, (typeof users)[number]>();
// Simulate external auth and one recorded page. The app still uses its normal Supabase
// clients, session cookies, access checks, database queries and mutation handlers.
const auth = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'POST,GET,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'authorization,apikey,content-type,x-client-info,x-supabase-api-version',
  );
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'OPTIONS') return res.end();
  const path = req.url?.split('?')[0];
  const token = req.headers.authorization?.slice('Bearer '.length) ?? '';
  if (req.method === 'GET' && token === 'campfit-local-service' &&
      decodeURIComponent(path ?? '') === `/storage/v1/object/crawl-snapshots/${capture.sourceId}/${capture.fetchedAt}__${capture.bodyHash}.json`) {
    return res.end(JSON.stringify(capture));
  }
  if (path === '/auth/v1/signup') {
    let body = '';
    for await (const data of req) body += data;
    const input = JSON.parse(body);
    if (input.email === 'friend@campfit.test' && input.password === 'fixture-only') {
      const user = {
        ...users[2], id: 'friend', email: input.email, user_metadata: input.data,
        created_at: new Date().toISOString(), email_confirmed_at: '',
      };
      confirmations.set('local-confirmation', user);
      return res.end(JSON.stringify(user));
    }
  }
  if (path === '/auth/v1/authorize') {
    const params = new URL(req.url!, origin).searchParams;
    const target = new URL(params.get('redirect_to') ?? '/', origin);
    if (target.origin === origin && params.get('provider') === 'google') {
      confirmations.set('local-google', {
        ...users[2], id: 'google-friend', email: 'google-friend@campfit.test', created_at: new Date().toISOString(),
      });
      target.searchParams.set('code', 'local-google');
      return res.writeHead(302, { Location: target.href }).end();
    }
  }
  if (path === '/auth/v1/token') {
    let body = '';
    for await (const data of req) body += data;
    const input = JSON.parse(body);
    const pending = input.code_verifier && confirmations.get(input.auth_code);
    const user = pending || users.find((u) => u.email === input.email);
    if (user && (pending || input.password === 'fixture-only')) {
      if (pending) {
        confirmations.delete(input.auth_code);
        user.email_confirmed_at = new Date().toISOString();
      }
      const id = randomUUID();
      sessions.set(id, user);
      return res.end(
        JSON.stringify({
          user,
          access_token: id,
          refresh_token: randomUUID(),
          expires_in: 3600,
          token_type: 'bearer',
        }),
      );
    }
  }
  if (path === '/auth/v1/admin/users' && token === 'campfit-local-service')
    return res.end(JSON.stringify({ users }));
  if (path === '/auth/v1/user' && sessions.has(token)) return res.end(JSON.stringify(sessions.get(token)));
  if (path === '/auth/v1/logout') {
    sessions.delete(token);
    return res.writeHead(204).end();
  }
  res.writeHead(401).end(JSON.stringify({ message: 'Invalid fixture login' }));
});

await resetTestDatabase();
await seed();
await closeTestPool();
// Build and serve with the same disposable database and auth origin. The
// dev server can restart between sign-in and the protected navigation.
const env: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  CAMPFIT_REGISTRATION_PREVIEW: '0',
  CAMPFIT_BROWSER_AUDIT: '1',
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  NEXT_TELEMETRY_DISABLED: '1',
  // Next also reads local dotenv files. Keep database precedence and
  // external side effects isolated even on a configured developer machine.
  PGHOST: '',
  PGUSER: '',
  PGPASSWORD: '',
  RESEND_API_KEY: '',
  RESEND_INBOUND_API_KEY: '',
  RESEND_INBOUND_WEBHOOK_SECRET: '',
  CAMPFIT_FORWARD_TO: '',
  STRIPE_SECRET_KEY: '',
  DATABASE_URL: database.href,
  NEXT_PUBLIC_SUPABASE_URL: `http://${host}:${authPort}`,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'campfit-local-anon',
  SUPABASE_SERVICE_ROLE_KEY: 'campfit-local-service',
  ADMIN_EMAILS: users[0].email,
  // Household planning for staff and the fixture parent as a pilot account.
  CAMPFIT_HOUSEHOLD_PLANNER: 'staff',
  CAMPFIT_HOUSEHOLD_PLANNER_ACCOUNTS: 'parent',
  // Staff write and preview registration prep; the fixture parent is a pilot account.
  CAMPFIT_REGISTRATION_PREP: 'staff',
  CAMPFIT_REGISTRATION_PREP_ACCOUNTS: 'parent',
  // Staff review care and fees and preview full-day quotes; the fixture parent is a pilot account.
  CAMPFIT_CARE_QUOTES: 'staff',
  CAMPFIT_CARE_QUOTES_ACCOUNTS: 'parent',
  // Staff record and preview registration dates; the fixture parent is a pilot account for dates and reminders.
  CAMPFIT_REGISTRATION_EVENTS: 'staff',
  CAMPFIT_REGISTRATION_EVENTS_ACCOUNTS: 'parent',
  CAMPFIT_REGISTRATION_REMINDERS: 'staff',
  CAMPFIT_REGISTRATION_REMINDERS_ACCOUNTS: 'parent',
  // Provider season view and insights for the fixture parent as a pilot director.
  CAMPFIT_PROVIDER_SEASON: 'staff',
  CAMPFIT_PROVIDER_SEASON_ACCOUNTS: 'parent',
  CAMPFIT_PROVIDER_INSIGHTS: 'staff',
  CAMPFIT_PROVIDER_INSIGHTS_ACCOUNTS: 'parent',
  // Session availability: admins import and bind, staff preview, the fixture parent is a pilot account. Email stays shadow.
  CAMPFIT_AVAILABILITY: 'staff',
  CAMPFIT_AVAILABILITY_ACCOUNTS: 'parent',
  CAMPFIT_AVAILABILITY_INGEST: 'staff',
  CAMPFIT_AVAILABILITY_ALERTS: 'staff',
  CAMPFIT_AVAILABILITY_ALERTS_ACCOUNTS: 'parent',
  NEXT_PUBLIC_APP_URL: origin,
};
const nextCli = 'node_modules/next/dist/bin/next';
execFileSync(process.execPath, [nextCli, 'build'], { env, stdio: 'inherit' });

auth.listen(authPort, host, () => {
  const next = spawn(process.execPath, [nextCli, 'start', '-H', host, '-p', String(port)], {
    stdio: 'inherit',
    env,
  });
  next.on('exit', (code) => {
    auth.close();
    process.exitCode = code ?? 1;
  });
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.once(signal, () => {
      next.kill(signal);
      auth.close();
    });
});
