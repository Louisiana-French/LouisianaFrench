/**
 * @jest-environment node
 */
const path = require('node:path');
const { ESLint } = require('eslint');

// Passing the config in keeps ESLint from importing it, which Jest doesn't allow.
const eslint = new ESLint({
  cwd: path.resolve(__dirname, '../../..'),
  overrideConfigFile: true,
  overrideConfig: require('../../../eslint.config.js')
});

// The promise rules read types, so app code must be linted as a file that exists.
const APP = 'src/identity/connector.js';
const APP_TS = 'src/identity/username.ts';

async function rules(code, filePath) {
  const [{ messages }] = await eslint.lintText(code, { filePath });
  return messages.map((m) => m.ruleId);
}

describe('eslint.config.js', () => {
  // The first two are what PR 483 and PR 493 fixed.
  test.each([
    [APP_TS, 'export function save(client: any) { const rpc = client.rpc as any; return rpc("save"); }\n'],
    [APP_TS, 'export function save(client: any) { const rpc = client.rpc!; return rpc("save"); }\n']
  ])('refuses it in TypeScript too', async (file, code) => {
    expect(await rules(code, file)).toContain('no-restricted-syntax');
  });

  test.each([
    'export function read(client) { const from = client.from; return from("profiles"); }\n',
    'export function save(client) { const rpc = client?.rpc; return rpc("save"); }\n',
    'export function save(client) { const { rpc } = client; return rpc("save"); }\n',
    'export function save(client) { const { rpc: call } = client; return call("save"); }\n'
  ])('refuses a client method taken off its client: %s', async (code) => {
    expect(await rules(code, APP)).toEqual(['no-restricted-syntax']);
  });

  test.each([
    'export const save = (client) => client.rpc("save");\n',
    'export const save = (client) => { const row = client.from("profiles"); return row; };\n',
    'export const save = (client) => { const call = (fn, args) => client.rpc(fn, args); return call; };\n',
    'export const range = (span) => { const from = span.from; return from; };\n',
    'export const leave = (connector) => { const { signUp, signOut } = connector; return [signUp, signOut]; };\n',
    'export const Screen = ({ route }) => { const { from } = route.params; return from; };\n',
    'export const isReady = (client) => { const ready = typeof client?.rpc === "function"; return ready; };\n'
  ])('allows %s', async (code) => {
    expect(await rules(code, APP)).toEqual([]);
  });

  test('knows __dirname in tests and jest in test helpers, and neither in the app', async () => {
    expect(await rules('export const here = __dirname;\n', 'src/__tests__/x.test.js')).toEqual([]);
    expect(await rules('export const fake = jest.fn();\n', 'src/test/x.js')).toEqual([]);
    expect(await rules('export const here = __dirname;\n', APP)).toEqual(['no-undef']);
  });

  const load = 'const load = async (read) => { await read(); };\n';

  // The first is what PR 458 fixed, the second what PR 530 fixed.
  test.each([
    ['export const start = (read, show) => { Promise.all([read()]).then(show); };\n', 'no-floating-promises'],
    [`${load}export const start = (read) => { load(read); };\n`, 'no-floating-promises'],
    ['export const start = (read) => setTimeout(async () => { await read(); }, 9);\n', 'no-misused-promises']
  ])('refuses a promise with no error handling: %s', async (code, rule) => {
    expect(await rules(code, APP)).toEqual([`@typescript-eslint/${rule}`]);
  });

  test.each([
    `${load}export const start = (read) => { load(read).catch(console.warn); };\n`,
    `${load}export const start = (read) => { void load(read); };\n`,
    `${load}export const start = async (read) => { await load(read); };\n`
  ])('allows a promise that is caught, awaited or marked with void: %s', async (code) => {
    expect(await rules(code, APP)).toEqual([]);
  });
});
