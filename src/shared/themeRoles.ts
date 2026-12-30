/**
 * The Theme roles (spec section 18), in one list: what each colours, whether a Theme may leave it
 * out, and the backgrounds it has to stand out from. Everything that walks the roles reads this:
 * the Theme reader and its contrast checks, the page's CSS variables and the tests that keep
 * docs/spec.md and DESIGN.md in step. A role is added here first.
 */

/** The backgrounds a colour can sit on. */
export type Ground =
  | 'canvas'
  | 'surface'
  | 'codeBackground'
  | 'selection'
  | 'searchMatch'
  | 'chipBackground';

type Spec = {
  /** Its name on screen, the only one a person reads there: the key is for Theme files. */
  label: string;
  /** What else it colours, read straight after `label`; left out when the label says it all. */
  use?: string;
  /** A Theme may leave it out, and nothing fills it in from another Theme. */
  optional?: true;
  /** One of the six roles only the code in a code block reads. */
  code?: true;
  /** Vibrant colours can change it. The rest, backgrounds, text, dividers and errors, stay the Theme's own. */
  vibrant?: true;
  /** The backgrounds it has to stand out from, by at least `least` to 1. */
  on?: readonly Ground[];
  /** 4.5 for text, which is what a role with `on` is when this is left out; 3 for a ring or an edge. */
  least?: 3;
};

const TEXT_GROUNDS = ['canvas', 'surface', 'codeBackground', 'selection'] as const;
/** What fields and the focus ring are drawn on: the page, and the panels over it. */
const EDGE_GROUNDS = ['canvas', 'surface'] as const;
/** The backgrounds code sits on: its own, and `selection` while it is selected. */
const CODE_GROUNDS = ['codeBackground', 'selection'] as const;

export const ROLES = {
  canvas: { label: 'Window background', use: 'and the Launchbar' },
  surface: { label: 'Panel background', use: 'the Command palette, menus and fields' },
  // Search marks sit in Titles and excerpts, and a match in a Note is `text`.
  text: { label: 'Text', on: [...TEXT_GROUNDS, 'searchMatch'] },
  textMuted: {
    label: 'Secondary text',
    use: 'dates, counts, Tags',
    on: [...TEXT_GROUNDS, 'searchMatch', 'chipBackground'],
  },
  textFaint: {
    label: 'Faint text',
    use: 'placeholders, markdown marks and quiet labels',
    on: TEXT_GROUNDS,
  },
  border: { label: 'Dividers', use: 'and Sidelines' },
  noteBorder: { label: 'Lines in Notes', use: 'rules, table lines and image edges' },
  selection: { label: 'Selection', use: 'rows and text', vibrant: true },
  focus: { label: 'Focus ring', vibrant: true, on: EDGE_GROUNDS, least: 3 },
  // A Link is text on the page and while it is selected; a filled button's words are `canvas` on it.
  accent: {
    label: 'Links and accents',
    use: 'the bars over the current View and Pane, filled buttons and the caret',
    vibrant: true,
    on: ['canvas', 'selection'],
  },
  codeBackground: { label: 'Code background', use: 'code blocks and inline code' },
  searchMatch: { label: 'Search matches', vibrant: true },
  // An Overdue chip's words are in it.
  error: { label: 'Error messages', on: [...TEXT_GROUNDS, 'chipBackground'] },
  fieldBorder: {
    label: 'Field edges',
    use: 'and those of buttons and checkboxes',
    optional: true,
    vibrant: true,
    on: EDGE_GROUNDS,
    least: 3,
  },
  chipBackground: {
    label: 'Chips',
    use: 'due dates and Attachments',
    optional: true,
    vibrant: true,
  },
  codeKeyword: {
    label: 'Keywords in code',
    use: 'HTML tag names',
    optional: true,
    code: true,
    vibrant: true,
    on: CODE_GROUNDS,
  },
  codeString: {
    label: 'Strings in code',
    use: 'regular expressions',
    optional: true,
    code: true,
    vibrant: true,
    on: CODE_GROUNDS,
  },
  codeNumber: {
    label: 'Numbers in code',
    use: 'booleans, constants and attribute names',
    optional: true,
    code: true,
    vibrant: true,
    on: CODE_GROUNDS,
  },
  codeFunction: {
    label: 'Functions in code',
    optional: true,
    code: true,
    vibrant: true,
    on: CODE_GROUNDS,
  },
  codeType: {
    label: 'Types in code',
    use: 'class names',
    optional: true,
    code: true,
    vibrant: true,
    on: CODE_GROUNDS,
  },
  codeComment: {
    label: 'Comments in code',
    optional: true,
    code: true,
    vibrant: true,
    on: CODE_GROUNDS,
  },
} as const satisfies Record<string, Spec>;

export type AnyRole = keyof typeof ROLES;
export type OptionalRole = {
  [R in AnyRole]: (typeof ROLES)[R] extends { optional: true } ? R : never;
}[AnyRole];
/** A role every Theme shows: one its file leaves out is filled in from Paper or Carbon. */
export type Role = Exclude<AnyRole, OptionalRole>;

/** A role Vibrant colours can change. */
export type VibrantRole = {
  [R in AnyRole]: (typeof ROLES)[R] extends { vibrant: true } ? R : never;
}[AnyRole];

/** What `role` is, with every field there to read. */
export const specOf = (role: AnyRole): Spec => ROLES[role];

export const ALL_ROLES = Object.keys(ROLES) as AnyRole[];
export const REQUIRED_ROLES = ALL_ROLES.filter((r): r is Role => !specOf(r).optional);
export const OPTIONAL_ROLES = ALL_ROLES.filter((r): r is OptionalRole => !!specOf(r).optional);
/** The code roles. One a Theme leaves out shows that kind of token in greys. */
export const CODE_ROLES = OPTIONAL_ROLES.filter((r) => specOf(r).code);
export const VIBRANT_ROLES = ALL_ROLES.filter((r): r is VibrantRole => !!specOf(r).vibrant);

/** The CSS variable a role is set as on the page: `textMuted` is `--text-muted`. */
export const variable = (role: string) =>
  `--${role.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
