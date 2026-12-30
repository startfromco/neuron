import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { REQUIRED_ROLES, variable } from './themeRoles';

// The renderer's stylesheet: the Theme bridge gives shadcn's colour tokens the Theme's roles.
const css = readFileSync(join(import.meta.dirname, '../renderer/theme.css'), 'utf8');
const ROLES = REQUIRED_ROLES.map((role) => `var(${variable(role)})`);
/** The edges of fields and checkboxes: an optional role, over the grey role that stands in for it. */
const EDGES = ['var(--field-border, var(--text-faint))', 'var(--field-border, var(--text-muted))'];
/** The chips of Due dates and Attachments, in the same way. */
const CHIPS = [
  'var(--chip-background, var(--selection))',
  'var(--chip-background, var(--search-match))',
];
const SHADCN = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'primary',
  'primary-foreground',
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'accent',
  'accent-foreground',
  'destructive',
  'border',
  'input',
  'ring',
];
const colours = new Map(
  [...css.matchAll(/--color-([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]),
);

test('every shadcn colour token is one of the thirteen Theme roles', () => {
  for (const token of SHADCN) expect(ROLES, `--color-${token}`).toContain(colours.get(token));
});

test('every colour in the stylesheet is a Theme role: no literal colours', () => {
  for (const [name, value] of [...colours].filter(([, value]) => value !== 'initial'))
    expect([...ROLES, ...EDGES, ...CHIPS], `--color-${name}`).toContain(value);
  expect(css).not.toMatch(/oklch\(|hsl\(|#[0-9a-f]{3,8}\b/i);
});

test('no motion: no animation import, every animate and ease value cleared', () => {
  expect(css).not.toMatch(/@import\s+['"](tw-animate-css|shadcn\/tailwind\.css)/);
  expect(css).not.toMatch(/@keyframes/);
  expect([...css.matchAll(/--(animate|ease)-[\w*-]+:\s*([^;]+);/g)].map((m) => m[2])).toEqual([
    'initial',
    'initial',
  ]);
});

test('scrollbars use a Theme role thumb on a transparent track', () => {
  const match = css.match(/scrollbar-color:\s*(var\(--[\w-]+\))\s+transparent;/);
  expect(match?.[0]).toBe('scrollbar-color: var(--text-faint) transparent;');
  expect(ROLES).toContain(match?.[1]);
});
