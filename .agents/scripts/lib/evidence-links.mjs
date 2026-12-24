/**
 * Evidence links in a pull request body that point at no file.
 *
 * Works from git, not the network, so it can't fail on a slow connection. A link is broken when
 * its ref is a placeholder (COMMIT, <sha>, HEAD…) or when its commit is in this clone and has no
 * such file. A commit this clone doesn't have (rebased away, another repository) is left alone.
 */

import { OWNER_REPO, tryRun } from './repo.mjs';

const RAW_LINK = /https:\/\/raw\.githubusercontent\.com\/([^/\s]+\/[^/\s]+)\/([^)\s"'`\]]+)/gi;
const COMMIT = /^[0-9a-f]{7,40}$/i;
const PLACEHOLDER = /^(?:commit|sha|branch|ref|head|todo|x{3,}|[<{$[%].*)$/i;

export function brokenEvidenceLinks(root, body) {
  const broken = [];
  const seen = new Set();
  for (const [url, repo, rest] of String(body || '').matchAll(RAW_LINK)) {
    if (seen.has(url)) continue;
    seen.add(url);
    const [ref, ...segments] = rest.replace(/[?#].*$/, '').split('/');
    const path = decodeURIComponent(segments.join('/'));
    if (PLACEHOLDER.test(ref)) {
      broken.push({ url, why: `"${ref}" is a placeholder, not a commit` });
      continue;
    }
    if (repo.toLowerCase() !== OWNER_REPO.toLowerCase() || !COMMIT.test(ref)) continue;
    if (!tryRun('git', ['cat-file', '-e', `${ref}^{commit}`], { cwd: root }).ok) continue;
    if (!tryRun('git', ['cat-file', '-e', `${ref}:${path}`], { cwd: root }).ok) {
      broken.push({ url, why: `commit ${ref} has no ${path || 'file'}` });
    }
  }
  return broken;
}
