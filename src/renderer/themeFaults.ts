import type { ThemeFault, ThemeProblem } from '../shared/theme';
import { ALL_ROLES, ROLES, VIBRANT_ROLES, type AnyRole } from '../shared/themeRoles';

/** `n` cut to one decimal, never rounded up: a ratio short of 4.5 must not read as 4.5. */
const cut = (n: number) => String(Math.floor(n * 10) / 10);

const LONGEST = 40;
/** What the file holds, as written, but never so long that one entry fills Settings. */
const brief = (written: string) =>
  written.length > LONGEST ? `${written.slice(0, LONGEST)}…` : written;

/** How many letters must be added, taken out or changed to make `a` into `b`. */
function edits(a: string, b: string) {
  let row = [...b, ''].map((_, j) => j);
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++)
      next.push(Math.min(row[j + 1]! + 1, next[j]! + 1, row[j]! + (a[i] === b[j] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
}

/** The one of `roles` that `key` was likely meant to be: the nearest one, at most a letter in three away and never more than two. */
function likely(key: string, roles: readonly AnyRole[]) {
  const plain = key.toLowerCase().replace(/[^a-z]/g, '');
  const most = Math.min(2, Math.floor(plain.length / 3));
  // Too long to be any role, so not worth comparing letter by letter.
  if (plain.length > LONGEST) return undefined;
  const [nearest] = roles
    .map((role) => ({ role, away: edits(plain, role.toLowerCase()) }))
    .filter(({ away }) => away <= most)
    .sort((x, y) => x.away - y.away);
  return nearest?.role;
}

/** Why the Theme file `name` is not shown, or not all of it, in plain words. */
export const problemText = (name: string, problem: NonNullable<ThemeProblem>) =>
  ({
    missing: `There’s no .neuron/themes/${name}.json, so Neuron shows Carbon.`,
    invalid: `.neuron/themes/${name}.json isn’t a Theme file Neuron can read, so it shows Carbon.`,
    newer: `.neuron/themes/${name}.json is from a newer Neuron, so some of it may not show.`,
  })[problem];

/**
 * A value that is no colour as its field shows it: a string without its quotes, unless it is blank or
 * has a line break, which a field cannot show; those stay as written, so they can be seen and emptied.
 */
export function fieldText(fault: ThemeFault & { kind: 'colour' }): string {
  const value: unknown = JSON.parse(fault.value);
  return typeof value === 'string' && /^.*\S.*$/.test(value) ? value : fault.value;
}

/**
 * What is wrong with one entry of a Theme file, in plain words: a role by its name on screen, and only
 * a name that is no role as the file has it. `both`: the file has two lists, so it says which. One in
 * a `vibrant` list says so, since the Theme's own colour of that name may be fine.
 */
export function faultText(fault: ThemeFault, both: boolean): string {
  const vibrant = fault.kind === 'fixed' || ('vibrant' in fault && fault.vibrant);
  const parts = [vibrant && 'vibrant', both && 'scheme' in fault && fault.scheme].filter(Boolean);
  const where = parts.length ? ` (${parts.join(', ')})` : '';
  switch (fault.kind) {
    case 'faint': {
      const needs = `It needs ${fault.least} to 1.`;
      if (!fault.vibrant || fault.vibrant === fault.role)
        return `${ROLES[fault.role].label}${where}: ${cut(fault.ratio)} to 1 on ${ROLES[fault.ground].label}. ${needs}`;
      // A vibrant background under the text, or one showing through the background the text is on.
      const through = fault.vibrant === fault.ground ? '' : ` on ${ROLES[fault.ground].label}`;
      return `${ROLES[fault.vibrant].label}${where}: ${cut(fault.ratio)} to 1 under ${ROLES[fault.role].label}${through}. ${needs}`;
    }
    case 'colour':
      return `${ROLES[fault.role].label}${where}: “${brief(fieldText(fault))}” isn’t a hex colour such as #1c1c1a, so it is ignored.`;
    case 'unknown': {
      const meant = likely(fault.key, fault.vibrant ? VIBRANT_ROLES : ALL_ROLES);
      return `“${brief(fault.key)}”${where} isn’t a Theme colour, so it is ignored.${meant ? ` Did you mean ${ROLES[meant].label}?` : ''}`;
    }
    case 'list':
      return `${fault.vibrant ? 'vibrant.' : ''}${fault.scheme} is ${brief(fault.value)}, not a list of colours in { }, so it is ignored.`;
    case 'fixed':
      return `${ROLES[fault.role].label}${where}: Vibrant colours never change it, so it is ignored.`;
    case 'spare':
      return `vibrant has a ${fault.scheme} list, but the Theme has no ${fault.scheme} colours, so it is ignored.`;
    case 'vibrant':
      return `vibrant is ${brief(fault.value)}, not a light or dark list of colours in { }, so it is ignored.`;
    case 'stray':
      return `“${brief(fault.key)}” in vibrant isn’t light or dark, so it is ignored.`;
  }
}

const MOST = 5;
/** Every fault as a line; more than five are cut to five and a count of the rest. */
export function faultLines(faults: readonly ThemeFault[], both: boolean): string[] {
  const lines = faults.slice(0, MOST).map((fault) => faultText(fault, both));
  const rest = faults.length - lines.length;
  return rest > 0 ? [...lines, `And ${rest} more.`] : lines;
}
