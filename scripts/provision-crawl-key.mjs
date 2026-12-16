// Run only in a deliberately armed CampFit production deployment. No SDK,
// subprocess, build output or command-line argument receives the model key.
import { pathToFileURL } from 'node:url';

export async function provisionCrawlKey(env, request = fetch) {
  const { VERCEL_TOKEN: token, VERCEL_PROJECT_ID: project, VERCEL_ORG_ID: team, ZAI_API_KEY: key } = env;
  if (env.GITHUB_REPOSITORY !== 'briananderson1222/campfit' || env.GITHUB_REF !== 'refs/heads/main' ||
      !token || !/^prj_[a-zA-Z0-9]+$/.test(project) || !/^team_[a-zA-Z0-9]+$/.test(team)) {
    throw new Error('Expected the CampFit main deployment and Vercel project settings.');
  }

  const base = `https://api.vercel.com/v10/projects/${project}/env?teamId=${team}`;
  const name = 'ZAI_API_KEY';
  async function call(query, body) {
    try {
      const response = await request(base + query, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(15000),
        body: body && JSON.stringify(body),
      });
      if (!response.ok) throw new Error();
      return await response.json();
    } catch {
      // Provider errors and bodies can include submitted values.
      throw new Error(`Vercel could not ${body ? 'create' : 'check'} the production crawl credential.`);
    }
  }

  const list = await call('&decrypt=false');
  const rows = Array.isArray(list) ? list : list?.envs;
  if (!Array.isArray(rows) || list.hiddenProductionEnvCount || list.pagination?.next) {
    throw new Error('Incomplete Vercel environment metadata. Check project access.');
  }
  const production = row => row.key === name && [row.target].flat().includes('production');
  if (rows.some(production)) return 'Production crawl credential already exists. Left unchanged.';
  if (!key?.trim()) throw new Error('Missing GitHub crawl credential.');

  const result = await call('&upsert=false', {
    key: name, value: key.trim(), type: 'sensitive', target: ['production'],
  });
  if (result?.failed?.length || ![result?.created].flat().some(row => row?.type === 'sensitive' && row.key === name)) {
    throw new Error('Vercel did not confirm creation of the production crawl credential.');
  }
  return 'Created a sensitive production crawl credential.';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(await provisionCrawlKey(process.env));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
