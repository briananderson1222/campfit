import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

// The release applies an explicit list. A migration left off it reaches
// production code without its tables, which takes the public pages down.
it('applies every migration from 024 onward at release', () => {
  const root = path.resolve(__dirname, '../..');
  const script = fs.readFileSync(path.join(root, 'scripts/deploy-invitations.ts'), 'utf8');
  const files = fs
    .readdirSync(path.join(root, 'prisma/migrations'))
    .filter((name) => name.endsWith('.sql') && name >= '024')
    .map((name) => name.replace(/\.sql$/, ''));
  expect(files.filter((name) => !script.includes(`'${name}'`))).toEqual([]);
});
