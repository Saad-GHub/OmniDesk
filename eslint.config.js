// ESLint flat config. Run with `npm run lint`.
const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  { ignores: ['node_modules/**', 'dist/**', 'website/vendor/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
      // Main process files use Node; the sandboxed pages use browser globals plus
      // the small module registry from module-loader.js.
      globals: { ...globals.node, ...globals.browser, omniDefine: 'readonly', omniRequire: 'readonly' }
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-empty': ['warn', { allowEmptyCatch: true }]
    }
  },
  // The download page uses standard browser modules.
  { files: ['website/**/*.js'], languageOptions: { sourceType: 'module' } }
];
