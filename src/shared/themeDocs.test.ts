import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { isBuiltIn } from './theme';
import {
  ALL_ROLES,
  CODE_ROLES,
  REQUIRED_ROLES,
  specOf,
  variable,
  type AnyRole,
  type Role,
} from './themeRoles';

// The built-in Theme files are the source of every colour; the documents that repeat one are held to them here.
const root = join(import.meta.dirname, '../..');
const spec = readFileSync(join(root, 'docs/spec.md'), 'utf8');
const design = readFileSync(join(root, 'DESIGN.md'), 'utf8');
type Listed = Partial<Record<AnyRole, string>>;
type File = { name: string; version: number; light?: Listed; dark?: Listed };
const files = readdirSync(join(import.meta.dirname, 'themes')).map((file) => ({
  id: file.replace('.json', ''),
  ...(JSON.parse(readFileSync(join(import.meta.dirname, 'themes', file), 'utf8')) as File),
}));
const coloursIn = ({ light, dark }: File) => (light ?? dark)!;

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
  expect(spec).toContain(`**${specOf('fieldBorder').label}.** \`fieldBorder\` is optional`);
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
      if (file.id !== 'neon') return named;
      const own = CODE_ROLES.map((role) => [`neon${variable(role).slice(1)}`, colours[role]]);
      return [...named, ['neon-lime', colours.accent], ['neon-focus', colours.focus], ...own];
    }),
  );
  expect(documented).toEqual(expected);
});
