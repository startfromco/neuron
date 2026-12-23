import { expect, test } from 'vitest';
import { ALL_ROLES, specOf } from './themeRoles';

test('every role has a plain name of its own, and nothing said of it on screen is a code name', () => {
  const labels = ALL_ROLES.map((role) => specOf(role).label);
  expect(new Set(labels).size).toBe(ALL_ROLES.length);
  for (const role of ALL_ROLES) {
    const { label, use } = specOf(role);
    expect(label, `${role}`).toMatch(/^[A-Z]/);
    expect(`${label} ${use ?? ''}`, `${role}`).not.toMatch(/[a-z][A-Z]/); // as in textMuted
  }
});
