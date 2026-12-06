import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { cask } from './cask';

const template = readFileSync(new URL('../packaging/neuron.rb', import.meta.url), 'utf8');
const sum = 'ab'.repeat(32);

test('cask writes the release’s version and checksum and keeps the rest', () => {
  const out = cask(template, '0.2.0', sum);
  expect(out).toContain('  version "0.2.0"\n');
  expect(out).toContain(`  sha256 "${sum}"\n`);
  expect(out).not.toContain('0.0.0');
  expect(out.replace('0.2.0', '0.0.0').replace(sum, '0'.repeat(64))).toBe(template);
  expect(out).toContain('com.apple.quarantine');
});

test('cask refuses a version that is not plain numbers', () => {
  expect(() => cask(template, 'v1.0.0-beta', sum)).toThrow('not a plain version number');
});
