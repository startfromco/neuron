import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// Onboarding is drawn from the shared components, so its field, select and buttons line up with Settings.
const source = readFileSync(join(import.meta.dirname, 'OnboardingView.tsx'), 'utf8');
const settings = readFileSync(join(import.meta.dirname, 'SettingsView.tsx'), 'utf8');

test('Onboarding sits in the shared Dialog with its field, select and buttons', () => {
  for (const part of ['dialog', 'input', 'button'])
    expect(source).toContain(`@/components/ui/${part}'`);
  expect(source).toContain("from './ChoiceField'");
  expect(source).not.toMatch(/<(button|input|select)\b|role="dialog"/);
});

test('Onboarding dims the window behind it', () => {
  expect(source).toMatch(/<DialogContent[^>]*\bdim\b/);
});

test('the hand-written field class is gone', () => {
  expect(source + settings).not.toMatch(/\bFIELD\b/);
});

test('no motion, no hue', () => {
  expect(source).not.toMatch(
    /animate-|transition|duration-|fade-|zoom-|slide-|primary|destructive/,
  );
});

test('two steps, with the special folders folded into the first', () => {
  expect(source).toMatch(/const STEPS = \['Notebook', 'Theme'\]/);
  expect(source).toContain('Customize folders');
  expect(source).toContain('<Collapsible open={showFolders}');
});
