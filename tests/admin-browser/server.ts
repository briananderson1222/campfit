import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { getTestDatabaseUrl, resetTestDatabase } from '../../scripts/test-db-reset';
import { closeTestPool } from '../integration/test-db';
import { seed } from './seed';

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
// Only the external auth service is simulated. The app still uses its normal Supabase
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
auth.listen(authPort, host, () => {
  // Turbopack dev intermittently failed JSON parsing on the calendar route in CI.
  // Keep the real responses and strict status checks, with the webpack dev server.
  const next = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'dev', '--webpack', '-H', host, '-p', String(port)],
    {
      stdio: 'inherit',
      env: {
        NODE_ENV: 'development',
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
        NEXT_PUBLIC_APP_URL: origin,
      },
    },
  );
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
