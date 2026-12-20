'use strict';

const js = require('@eslint/js');

module.exports = [
  {
    ignores: ['reference/**', '.homeybuild/**', 'node_modules/**', 'coverage/**'],
  },
  {
    ...js.configs.recommended,
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        Buffer: 'readonly', URL: 'readonly', URLSearchParams: 'readonly',
        setTimeout: 'readonly', clearTimeout: 'readonly',
        structuredClone: 'readonly',
      },
    },
    rules: {
      ...js.configs.recommended.rules,
      indent: ['error', 2],
      quotes: ['error', 'single'],
      semi: ['error', 'always'],
    },
  },
  {
    files: ['settings/**/*.js', 'drivers/*/pair/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { Homey: 'readonly', document: 'readonly', window: 'readonly' },
    },
    rules: { 'no-unused-vars': ['error', { varsIgnorePattern: '^onHomeyReady$' }] },
  },
];
