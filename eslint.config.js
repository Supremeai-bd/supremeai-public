import js from '@eslint/js';
import globals from 'globals';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

/**
 * Pragmatic baseline lint config.
 *
 * The goal is to stop new damage (floating promises, unused code, `any`
 * sprawl, React hook mistakes) rather than to fail on the 100k lines of
 * legacy code that already exist. Rules that legacy code violates en masse
 * are set to `warn`; correctness rules are `error`.
 */
export default tseslint.config(
  {
    ignores: [
      'dev-dist/**',
      'dist/**',
      'node_modules/**',
      'src-tauri/target/**',
      'src-tauri/gen/**',
      'coverage/**',
      'packages/*/node_modules/**',
      'packages/vscode-extension/out/**',
    ],
  },

  // JS/config files
  {
    files: ['**/*.{js,mjs,cjs}'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
  },

  // TypeScript + TSX
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
    plugins: { 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    rules: {
      // --- correctness: fail the build ---
      'react-hooks/rules-of-hooks': 'error',
      // বাংলা মন্তব্য: অডিট Cat15/Cat16 — মূল accessibility (a11y) নিয়মগুলো বিল্ড টাইমেই যাচাই।
      'jsx-a11y/alt-text': 'error',
      'jsx-a11y/aria-props': 'error',
      'jsx-a11y/aria-proptypes': 'error',
      'jsx-a11y/aria-role': 'error',
      'jsx-a11y/aria-unsupported-elements': 'error',
      'jsx-a11y/role-has-required-aria-props': 'error',
      'jsx-a11y/role-supports-aria-props': 'error',
      'jsx-a11y/tabindex-no-positive': 'error',
      'jsx-a11y/no-access-key': 'error',
      'jsx-a11y/scope': 'error',
      'jsx-a11y/heading-has-content': 'error',
      'jsx-a11y/iframe-has-title': 'error',
      'no-const-assign': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-self-assign': 'error',
      'no-unsafe-negation': 'error',
      'no-useless-catch': 'warn',
      'no-empty': ['warn', { allowEmptyCatch: true }],

      // --- no floating promises in server code ---
      // (#590 #21) type-aware block নিচে tsconfig-covered production code-তে error;
      // এখানে 'off' থাকে কারণ tests/functions-এর জন্য type info নেই।
      '@typescript-eslint/no-floating-promises': 'off',

      // --- ESLint 10 opinionated rules that flag intentional idioms ---
      // `let x = null; try { x = await f() } catch { x = null }` is a deliberate
      // defensive pattern throughout this codebase, not a bug.
      'no-useless-assignment': 'warn',
      'preserve-caught-error': 'warn',
      // `\[` inside a character class is redundant but kept for readability.
      'no-useless-escape': 'warn',

      // --- legacy debt: report but do not block ---
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      '@typescript-eslint/no-empty-object-type': 'warn',
      '@typescript-eslint/no-unsafe-function-type': 'warn',
      '@typescript-eslint/ban-ts-comment': 'warn',
      '@typescript-eslint/no-require-imports': 'warn',
      '@typescript-eslint/no-namespace': 'warn',

      // --- already clean elsewhere; keep it that way ---
      'no-console': 'off',
      eqeqeq: ['warn', 'smart'],
      'prefer-const': 'warn',
      'no-var': 'error',

      // বাংলা মন্তব্য: Safari Private Mode ও সীমিত WebView ক্র্যাশ রোধে সরাসরি আনগার্ডেড localStorage নিষিদ্ধ (Issue #309)।
      'no-restricted-globals': [
        'error',
        {
          name: 'localStorage',
          message:
            'Use safeStorage from src/utils/safeStorage.ts instead of direct localStorage (#309).',
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'window',
          property: 'localStorage',
          message:
            'Use safeStorage from src/utils/safeStorage.ts instead of window.localStorage (#309).',
        },
        {
          object: 'globalThis',
          property: 'localStorage',
          message:
            'Use safeStorage from src/utils/safeStorage.ts instead of globalThis.localStorage (#309).',
        },
      ],
    },
  },

  // Canonical safeStorage wrapper + tests may access native localStorage directly
  {
    files: ['src/utils/safeStorage.ts'],
    rules: {
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
    },
  },

  // Tests may use any and don't need the strictness above
  {
    files: ['**/*.test.{ts,tsx}', 'src/test/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
    },
  },

  // (#590 #21) Type-aware floating-promise enforcement — ঠিক tsconfig-covered
  // production code-র জন্য (tests/functions-এ type info নেই, তাই ওখানে 'off')।
  // ignoreVoid: true — intentional `void somePromise()` idiom আগের মতো চলবে।
  // বাংলা মন্তব্য: client-side-এ legacy ৭৯টা site আছে (mass-violation → warn,
  // config-এর নিজের নীতি); src/server একদম পরিষ্কাব বলে সেখানে error।
  {
    files: ['src/**/*.{ts,tsx}', 'server.ts', 'vite.config.ts'],
    ignores: ['**/*.test.{ts,tsx}', 'src/test/**'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': ['warn', { ignoreVoid: true }],
    },
  },
  {
    files: ['src/server/**/*.{ts,tsx}', 'server.ts'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: true }],
    },
  }
);
