/**
 * Evidence links in a pull request body that point at no file.
 *
 * Works from git, not the network, so it can't fail on a slow connection. A link is broken when
 * its ref is a placeholder (COMMIT, <sha>, HEAD…) or when its commit is in this clone and has no
 * such file. A commit this clone doesn't have (rebased away), a branch name and another repository
 * are left alone, unless its ref is a placeholder.
 */

import { FORMER_OWNER_REPO, OWNER_REPO, tryRun } from './repo.mjs';

const RAW_LINK =
  /https:\/\/raw\.githubusercontent\.com\/([^/\s]+\/[^/\s]+)\/((?:<[^>\n]*>|&lt;\S*?&gt;)?[^)\s"'`\]<>|]*)/gi;
const COMMIT = /^[0-9a-f]{7,40}$/i;
const PLACEHOLDER =
  /^(?:(?:your[-_])?(?:commit|sha1?|head|branch|ref|placeholder|tbd|todo)(?:[-_]?(?:sha|hash|id|here)|[~^]\d*)?|x{3,}|\.{3,}|(?:[<{$[%]|&lt;).*)$/i;
const REPOS = new Set([OWNER_REPO, FORMER_OWNER_REPO].map((name) => name.toLowerCase()));

function decoded(path) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path; // A stray "%": git then finds no such file.
  }
}

export function brokenEvidenceLinks(root, body) {
  const broken = [];
  const seen = new Set();
  for (const [match, repo, tail] of String(body || '').matchAll(RAW_LINK)) {
    // Punctuation right after a bare link belongs to the sentence, not to the address.
    const rest = tail.replace(/[?#].*$/, '').replace(/[.,;:!*_]+$/, (end) => (tail === end ? end : ''));
    const url = match.slice(0, match.length - tail.length) + rest;
    if (seen.has(url)) continue;
    seen.add(url);
    const [ref, ...segments] = rest.split('/');
    const path = decoded(segments.join('/'));
    if (PLACEHOLDER.test(ref)) {
      broken.push({ url, why: `"${ref}" is a placeholder, not a commit` });
      continue;
    }
    if (!REPOS.has(repo.toLowerCase()) || !COMMIT.test(ref)) continue;
    if (!tryRun('git', ['cat-file', '-e', `${ref}^{commit}`], { cwd: root }).ok) continue;
    const kind = tryRun('git', ['cat-file', '-t', `${ref}:${path}`], { cwd: root });
    if (!kind.ok || kind.out !== 'blob') {
      broken.push({ url, why: `commit ${ref} has no file ${path}`.trim() });
    }
  }
  return broken;
}
