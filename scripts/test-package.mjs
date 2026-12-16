import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const root = process.cwd();
const require = createRequire(import.meta.url);
const temporaryDirectory = mkdtempSync(join(root, '.package-test-'));

try {
  const output = execFileSync(
    'npm',
    ['pack', '--ignore-scripts', '--json', '--pack-destination', temporaryDirectory],
    { cwd: root, encoding: 'utf8' },
  );
  const result = JSON.parse(output);
  const { filename } = Array.isArray(result) ? result[0] : Object.values(result)[0];
  execFileSync('tar', ['-xzf', join(temporaryDirectory, filename), '-C', temporaryDirectory]);

  const scope = join(temporaryDirectory, 'node_modules', '@corti');
  mkdirSync(scope, { recursive: true });
  renameSync(join(temporaryDirectory, 'package'), join(scope, 'ai-sdk-adapter'));

  for (const [mode, extension] of [
    ['import', 'mts'],
    ['require', 'cts'],
  ]) {
    const fixture = join(temporaryDirectory, `consumer.${extension}`);
    writeFileSync(
      fixture,
      "import { convertToParams, type CortiUIMessage } from '@corti/ai-sdk-adapter';\n" +
        'const messages: CortiUIMessage[] = [];\nvoid convertToParams(messages);\n',
    );
    execFileSync(
      process.execPath,
      [
        require.resolve('typescript/bin/tsc'),
        '--noEmit',
        '--module',
        'NodeNext',
        '--moduleResolution',
        'NodeNext',
        '--target',
        'ES2022',
        '--skipLibCheck',
        fixture,
      ],
      { cwd: root, stdio: 'inherit' },
    );
    const source =
      mode === 'import'
        ? "import * as adapter from '@corti/ai-sdk-adapter';"
        : "const adapter = require('@corti/ai-sdk-adapter');";
    writeFileSync(
      join(temporaryDirectory, `consumer.${mode === 'import' ? 'mjs' : 'cjs'}`),
      `${source}\nif (typeof adapter.convertToParams !== 'function') throw new Error('Missing export');\n`,
    );
    execFileSync(
      process.execPath,
      [join(temporaryDirectory, `consumer.${mode === 'import' ? 'mjs' : 'cjs'}`)],
      {
        cwd: root,
        stdio: 'inherit',
      },
    );
  }
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
