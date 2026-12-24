'use strict';

const { createPrivateKey, sign } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const TIMEOUT_MS = 60_000;

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

function signToken(header, claims, privateKey) {
  const body = `${encode({ typ: 'JWT', ...header })}.${encode(claims)}`;
  const options = header.alg === 'ES256' ? { key: privateKey, dsaEncoding: 'ieee-p1363' } : privateKey;
  return `${body}.${sign('sha256', Buffer.from(body), options).toString('base64url')}`;
}

/** Reads the key file that an environment variable points at. Errors never quote the file. */
function readKeyFile(name, { env, root }) {
  if (!env[name]) throw new Error(`${name} is not set. See "Release to everyone" in docs/releasing.md.`);
  let file;
  let text;
  try {
    file = fs.realpathSync(env[name]);
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(`Cannot read the file that ${name} points at (${error.code}).`);
  }
  if (!path.relative(fs.realpathSync(root), file).startsWith('..')) {
    throw new Error(`${name} points inside this repository. Move the key out of it, so it can never be committed.`);
  }
  return text;
}

function parsePrivateKey(name, pem) {
  try {
    return createPrivateKey(pem);
  } catch {
    throw new Error(`The file that ${name} points at does not hold a usable private key.`);
  }
}

function errorDetail(text) {
  try {
    const body = JSON.parse(text);
    if (body.errors) return body.errors.map((error) => error.detail || error.title).join(' ');
    return body.error?.message || body.error_description || body.error || 'no reason given';
  } catch {
    return 'no reason given';
  }
}

/**
 * One request to a store. Failures say what the store answered, never what we sent, because the
 * request holds the token. `noAnswer` marks a request that may still have gone through.
 */
async function request(fetch, store, method, url, { headers, body } = {}) {
  let response;
  let text;
  try {
    response = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    text = await response.text();
  } catch {
    throw Object.assign(new Error(`${store} did not answer.`), { noAnswer: true });
  }
  if (!response.ok) {
    throw Object.assign(new Error(`${store} answered ${response.status}: ${errorDetail(text)}`), {
      noAnswer: response.status >= 500
    });
  }
  return text ? JSON.parse(text) : null;
}

module.exports = { parsePrivateKey, readKeyFile, request, signToken };
