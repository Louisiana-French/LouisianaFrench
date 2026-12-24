// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const globals = require('globals');

const TESTS = ['jest.setup.js', '**/__tests__/**/*.{js,jsx,ts,tsx}', 'src/test/**/*.{js,jsx,ts,tsx}'];

// A Supabase client reads `this`, so a method kept in a variable throws on the real client. Fakes
// made of plain functions don't show it.
const CLIENT = '/^(client|supabase)$|Client$/';
const METHOD = '/^(from|rpc|channel|getUser|getSession|signOut|signUp|signIn\\w+|updateUser|invoke)$/';
const detachedMethod = ['MemberExpression.init', ...['Chain', 'TSAs', 'TSNonNull'].map((e) => `${e}Expression.init > MemberExpression`)]
  .map((read) => `VariableDeclarator[id.type='Identifier'] > ${read}[object.name=${CLIENT}][property.name=${METHOD}]`)
  .concat(`VariableDeclarator[init.name=${CLIENT}] > ObjectPattern.id > Property[key.name=${METHOD}]`)
  .map((selector) => ({
    selector,
    message: 'This client method loses its `this`. Call it on the client: client.rpc(...), or (fn, args) => client.rpc(fn, args).'
  }));

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/**', '.scratch/**', 'tmp/**', 'supabase/functions/**']
  },
  {
    files: ['src/**/*.{js,jsx,ts,tsx}'],
    ignores: TESTS,
    rules: {
      'no-restricted-syntax': ['error', ...detachedMethod]
    }
  },
  {
    files: TESTS,
    languageOptions: {
      globals: { ...globals.jest, __dirname: 'readonly', __filename: 'readonly' }
    }
  }
]);
