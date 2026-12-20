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
    },
    rules: {
      ...js.configs.recommended.rules,
      indent: ['error', 2],
      quotes: ['error', 'single'],
      semi: ['error', 'always'],
    },
  },
];
