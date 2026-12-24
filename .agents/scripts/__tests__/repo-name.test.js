/**
 * @jest-environment node
 */
const fs = require('node:fs');
const path = require('node:path');

// The repository moved once and the scripts kept writing links to the old owner. Only CI knows the
// real name: a local clone may still use the old remote, which GitHub redirects.
const inCI = process.env.GITHUB_REPOSITORY ? it : it.skip;

inCI('names the repository this code lives in', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../lib/repo.mjs'), 'utf8');
  const [, ownerRepo] = /OWNER_REPO = '([^']+)'/.exec(source);
  expect(ownerRepo.toLowerCase()).toBe(process.env.GITHUB_REPOSITORY.toLowerCase());
});
