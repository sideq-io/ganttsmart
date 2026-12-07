import js from '@eslint/js';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import globals from 'globals';

const sharedTsRules = {
  'no-console': ['warn', { allow: ['warn', 'error'] }],
  '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
  '@typescript-eslint/switch-exhaustiveness-check': 'error',
};

export default tseslint.config(
  { ignores: ['dist', 'server-dist'] },
  {
    // Browser app (and root build configs). The server has its own block below.
    extends: [js.configs.recommended, ...tseslint.configs.strictTypeChecked, jsxA11y.flatConfigs.recommended],
    files: ['**/*.{ts,tsx}'],
    ignores: ['server/**'],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.browser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      ...sharedTsRules,
    },
  },
  {
    // Test files do not use React Fast Refresh HMR
    files: ['**/*.test.{ts,tsx}', '**/*.spec.{ts,tsx}'],
    ignores: ['server/**'],
    rules: {
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    // Node server (Cloud Run): Node globals, no React rules.
    extends: [js.configs.recommended, ...tseslint.configs.strictTypeChecked],
    files: ['server/**/*.ts'],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.node,
      parserOptions: {
        project: './tsconfig.server-test.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: sharedTsRules,
  },
);
