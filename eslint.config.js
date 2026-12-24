// https://docs.expo.dev/guides/using-eslint/
/* global __dirname */
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const globals = require('globals');

// Expo's config brings the TypeScript parser and rules, but turns them on for .ts files only.
const typescript = expoConfig.flat().find(({ plugins }) => plugins?.['@typescript-eslint']);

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
    // A promise nobody awaits must end in .catch(...), or in `void` when it handles its own errors.
    files: ['App.js', 'src/**/*.{js,jsx,ts,tsx}'],
    ignores: TESTS,
    languageOptions: {
      parser: typescript.languageOptions.parser,
      parserOptions: { projectService: true, tsconfigRootDir: __dirname }
    },
    plugins: typescript.plugins,
    rules: {
      '@typescript-eslint/no-floating-promises': [
        'error',
        { allowForKnownSafeCalls: [{ from: 'file', name: ['playAudioKey', 'playFeedback'] }] }
      ],
      '@typescript-eslint/no-misused-promises': 'error'
    }
  },
  {
    files: TESTS,
    languageOptions: {
      globals: { ...globals.jest, __dirname: 'readonly', __filename: 'readonly' }
    }
  }
]);
