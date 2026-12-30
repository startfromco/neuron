import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { isBuiltIn } from './theme';
import {
  ALL_ROLES,
  CODE_ROLES,
  REQUIRED_ROLES,
  specOf,
  VIBRANT_ROLES,
  variable,
  type AnyRole,
  type Role,
} from './themeRoles';

// The built-in Theme files are the source of every colour; the documents that repeat one are held to them here.
const root = join(import.meta.dirname, '../..');
const spec = readFileSync(join(root, 'docs/spec.md'), 'utf8');
const design = readFileSync(join(root, 'DESIGN.md'), 'utf8');
type Listed = Partial<Record<AnyRole, string>>;
type Lists = { light?: Listed; dark?: Listed };
type File = Lists & { name: string; version: number; vibrant: Lists };
const files = readdirSync(join(import.meta.dirname, 'themes')).map((file) => ({
  id: file.replace('.json', ''),
  ...(JSON.parse(readFileSync(join(import.meta.dirname, 'themes', file), 'utf8')) as File),
}));
const coloursIn = ({ light, dark }: Lists) => (light ?? dark)!;

/** The spec's Markdown table whose heading row starts with `head`: its headings, then its rows, each a list of cells. */
const table = (head: string) => {
  const lines = spec.slice(spec.indexOf(`\n${head}`) + 1).split('\n');
  const [headings, , ...rows] = lines
    .slice(
      0,
      lines.findIndex((line) => !line.startsWith('|')),
    )
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim().replaceAll('`', '')),
    );
  return { headings: headings!, rows };
};

test('every built-in Theme file is offered, holds one list, and sets every required role and nothing unknown', () => {
  for (const file of files) {
    expect(isBuiltIn(file.id), `${file.id}`).toBe(true);
    expect([file.light, file.dark].filter(Boolean), `${file.id}`).toHaveLength(1);
    const keys = Object.keys(coloursIn(file));
    expect(keys, `${file.id}`).toEqual(expect.arrayContaining(REQUIRED_ROLES));
    expect(ALL_ROLES, `${file.id}`).toEqual(expect.arrayContaining(keys));
    // Its vibrant colours are for the same list, in the order the Themes screen has them.
    expect(Object.keys(file.vibrant), `${file.id}`).toEqual([file.light ? 'light' : 'dark']);
    const vibrant = Object.keys(coloursIn(file.vibrant));
    expect(vibrant, `${file.id}`).toEqual(VIBRANT_ROLES.filter((role) => vibrant.includes(role)));
  }
});

/** Each role of `roles` with the name the screen has for it. */
const named = (roles: readonly AnyRole[]) => roles.map((role) => [role, specOf(role).label]);

test('spec section 18 gives each role the name the screen has for it', () => {
  for (const [head, roles] of [
    ['| Role | On screen | Used for |', REQUIRED_ROLES],
    ['| Role | On screen | Colours |', CODE_ROLES],
  ] as const)
    expect(table(head).rows.map((cells) => cells.slice(0, 2))).toEqual(named(roles));
  expect(table('| Role | On screen | Carbon |').rows.map((cells) => cells.slice(0, 2))).toEqual(
    named(VIBRANT_ROLES),
  );
  for (const role of ['fieldBorder', 'chipBackground'] as const)
    expect(spec).toContain(`**${specOf(role).label}.** \`${role}\` is optional`);
});

test("the role table in spec section 18 has every required role in order, and each built-in Theme's colours", () => {
  const { headings, rows } = table('| Role | On screen | Used for |');
  const columns = files.map((file) => `${file.name} (${file.light ? 'light' : 'dark'})`);
  expect(headings.slice(3).sort()).toEqual(columns.sort());
  for (const file of files) {
    const column = headings.findIndex((cell) => cell.startsWith(`${file.name} (`));
    expect(
      rows.map((cells) => [cells[0], cells[column]]),
      `${file.name}`,
    ).toEqual(REQUIRED_ROLES.map((role) => [role, coloursIn(file)[role]]));
  }
});

test("the code role table in spec section 18 has every code role in order, and Neon's colours", () => {
  const { headings, rows } = table('| Role | On screen | Colours |');
  const neon = coloursIn(files.find((file) => file.id === 'neon')!);
  expect(headings.at(-1)).toBe('Neon');
  expect(rows.map((cells) => [cells[0], cells.at(-1)])).toEqual(
    CODE_ROLES.map((role) => [role, neon[role]]),
  );
});

test("the vibrant table in spec section 18 has each built-in Theme's vibrant colours", () => {
  const { headings, rows } = table('| Role | On screen | Carbon |');
  expect(headings.slice(2).sort()).toEqual(files.map((file) => file.name).sort());
  for (const file of files) {
    const column = headings.indexOf(file.name);
    expect(
      rows.map((cells) => cells[column]),
      `${file.name}`,
    ).toEqual(VIBRANT_ROLES.map((role) => coloursIn(file.vibrant)[role] ?? 'not set'));
  }
});

/** DESIGN.md's name for each required role but `focus` and `accent`, which are ink outside Neon. */
const NAMED: Record<Exclude<Role, 'focus' | 'accent'>, string> = {
  canvas: 'paper',
  surface: 'sheet',
  text: 'ink',
  textMuted: 'pencil',
  textFaint: 'graphite',
  border: 'rule',
  noteBorder: 'note-rule',
  selection: 'highlight',
  codeBackground: 'code-paper',
  searchMatch: 'found',
  error: 'error-ink',
};
/** What DESIGN.md puts before those names for a Theme: Paper has none, and Pencil is `night-`. */
const prefix = (id: string) => ({ paper: '', pencil: 'night-' })[id] ?? `${id}-`;

test("the colours at the top of DESIGN.md are the built-in Themes'", () => {
  const block = /^colors:\n((?: {2}.*\n)+)/m.exec(design)![1]!;
  const documented = Object.fromEntries(
    block
      .trimEnd()
      .split('\n')
      .map((line) => line.trim().replaceAll("'", '').split(': ')),
  );
  const expected = Object.fromEntries(
    files.flatMap((file) => {
      const colours = coloursIn(file);
      const named = Object.entries(NAMED).map(([role, name]) => [
        prefix(file.id) + name,
        colours[role as Role],
      ]);
      named.push(
        ...Object.entries(coloursIn(file.vibrant)).map(([role, colour]) => [
          `${prefix(file.id)}vibrant-${variable(role as AnyRole).slice(2)}`,
          colour,
        ]),
      );
      if (file.id !== 'neon') return named;
      const own = CODE_ROLES.map((role) => [`neon${variable(role).slice(1)}`, colours[role]]);
      return [...named, ['neon-lime', colours.accent], ['neon-focus', colours.focus], ...own];
    }),
  );
  expect(documented).toEqual(expected);
});
