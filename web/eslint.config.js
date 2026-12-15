// @ts-check
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Names in the stream are attacker-controlled (a file can be called "<img onerror=…>").
// They reach the page only through textContent or SDF text (CLAUDE.md, ADR 0006).
const noHtml = 'Untrusted text must never become HTML. Use textContent and sanitize/.';

export default defineConfig(
  globalIgnores(['dist/', 'src/protocol/generated/']),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      globals: globals.browser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      'no-restricted-properties': [
        'error',
        { property: 'innerHTML', message: noHtml },
        { property: 'outerHTML', message: noHtml },
        { property: 'insertAdjacentHTML', message: noHtml },
        { property: 'setHTMLUnsafe', message: noHtml },
        { property: 'createContextualFragment', message: noHtml },
        { property: 'srcdoc', message: noHtml },
        { object: 'document', property: 'write', message: noHtml },
        { object: 'document', property: 'writeln', message: noHtml },
      ],
      'no-eval': 'error',
      'no-new-func': 'error',
    },
  },
  {
    files: ['**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },
);
