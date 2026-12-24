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

async function rules(code, filePath) {
  const [{ messages }] = await eslint.lintText(code, { filePath });
  return messages.map((m) => m.ruleId);
}

describe('eslint.config.js', () => {
  // The first two are what PR 483 and PR 493 fixed.
  test.each([
    ['src/identity/x.ts', 'export function save(client: any) { const rpc = client.rpc as any; return rpc("save"); }\n'],
    ['src/identity/x.ts', 'export function save(client: any) { const rpc = client.rpc!; return rpc("save"); }\n']
  ])('refuses it in TypeScript too', async (file, code) => {
    expect(await rules(code, file)).toContain('no-restricted-syntax');
  });

  test.each([
    'export function read(client) { const from = client.from; return from("profiles"); }\n',
    'export function save(client) { const rpc = client?.rpc; return rpc("save"); }\n',
    'export function save(client) { const { rpc } = client; return rpc("save"); }\n',
    'export function save(client) { const { rpc: call } = client; return call("save"); }\n'
  ])('refuses a client method taken off its client: %s', async (code) => {
    expect(await rules(code, 'src/identity/x.js')).toEqual(['no-restricted-syntax']);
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
    expect(await rules(code, 'src/identity/x.js')).toEqual([]);
  });

  test('knows __dirname in tests and jest in test helpers, and neither in the app', async () => {
    expect(await rules('export const here = __dirname;\n', 'src/__tests__/x.test.js')).toEqual([]);
    expect(await rules('export const fake = jest.fn();\n', 'src/test/x.js')).toEqual([]);
    expect(await rules('export const here = __dirname;\n', 'src/x.js')).toEqual(['no-undef']);
  });
});
