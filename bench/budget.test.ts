import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { expect, test } from 'vitest';
import { DEFAULTS } from '../src/shared/settings';
import { CHANGED_DEFAULTS, verdict } from './budget';

test('a check passes up to 20% over budget and fails beyond it', () => {
  expect(verdict(500, 800)).toBe('pass');
  expect(verdict(960, 800)).toBe('pass');
  expect(verdict(961, 800)).toBe('FAIL');
});

test('the Settings the bench changes start from the app’s defaults', () => {
  expect(DEFAULTS).toMatchObject(CHANGED_DEFAULTS);
});

// The harness runs in Node itself, which, unlike Vitest, takes no import without its extension and
// no JSON file without its type.
const inNode = (code: string) =>
  execFileSync(
    process.execPath,
    ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', code],
    { stdio: 'pipe', encoding: 'utf8' },
  );
const url = (file: string) => new URL(file, import.meta.url).href;

const files = readdirSync(new URL('.', import.meta.url)).filter(
  (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
);

// Some of these start their work when imported (`run.ts`, `net.ts`). Node loads and links every
// import before it runs the first, so the exit comes after all are loaded and before any has run.
test.each(files)('Node can load bench/%s and all it imports', (file) => {
  const exit = 'data:text/javascript,console.log("loaded");process.exit()';
  expect(inNode(`import '${exit}'; import '${url(file)}';`)).toBe('loaded\n');
});

test.each(['budget.ts', 'corner.ts', 'drive.ts', 'net-kit.ts', 'test-notebook.ts'])(
  'Node can run bench/%s as a module',
  (file) => {
    expect(inNode(`await import('${url(file)}'); console.log('ran');`)).toBe('ran\n');
  },
);
