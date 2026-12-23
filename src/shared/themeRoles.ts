/**
 * The Theme roles (spec section 18), in one list: what each colours, whether a Theme may leave it
 * out, and the backgrounds it has to stand out from. Everything that walks the roles reads this:
 * the Theme reader and its contrast checks, the page's CSS variables and the tests that keep
 * docs/spec.md and DESIGN.md in step. A role is added here first.
 */

/** The backgrounds a colour can sit on. */
export type Ground = 'canvas' | 'surface' | 'codeBackground' | 'selection' | 'searchMatch';

type Spec = {
  /** What it colours, as spec section 18 has it but short. */
  use: string;
  /** A Theme may leave it out, and nothing fills it in from another Theme. */
  optional?: true;
  /** One of the six roles only the code in a code block reads. */
  code?: true;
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
  canvas: { use: 'the window and Launchbar' },
  surface: { use: 'the Command palette, menus and fields' },
  // Search marks sit in Titles and excerpts, and a match in a Note is `text`.
  text: { use: 'body text', on: [...TEXT_GROUNDS, 'searchMatch'] },
  textMuted: { use: 'dates, counts, Tags', on: [...TEXT_GROUNDS, 'searchMatch'] },
  textFaint: { use: 'placeholders, markdown marks and quiet labels', on: TEXT_GROUNDS },
  border: { use: 'Sidelines and dividers' },
  noteBorder: { use: 'the lines in a Note' },
  selection: { use: 'selected rows and selected text' },
  focus: { use: 'the keyboard focus ring', on: EDGE_GROUNDS, least: 3 },
  // A Link is text on the page and while it is selected; a filled button's words are `canvas` on it.
  accent: {
    use: 'Links, the bars over the current View and Pane, filled buttons and the caret',
    on: ['canvas', 'selection'],
  },
  codeBackground: { use: 'code blocks and inline code' },
  searchMatch: { use: 'highlighted matches' },
  error: { use: 'error messages', on: TEXT_GROUNDS },
  fieldBorder: {
    use: 'the edges of fields and checkboxes',
    optional: true,
    on: EDGE_GROUNDS,
    least: 3,
  },
  codeKeyword: { use: 'keywords and HTML tag names', optional: true, code: true, on: CODE_GROUNDS },
  codeString: {
    use: 'strings and regular expressions',
    optional: true,
    code: true,
    on: CODE_GROUNDS,
  },
  codeNumber: {
    use: 'numbers, booleans, constants and attribute names',
    optional: true,
    code: true,
    on: CODE_GROUNDS,
  },
  codeFunction: { use: 'function names', optional: true, code: true, on: CODE_GROUNDS },
  codeType: { use: 'type and class names', optional: true, code: true, on: CODE_GROUNDS },
  codeComment: { use: 'comments', optional: true, code: true, on: CODE_GROUNDS },
} as const satisfies Record<string, Spec>;

export type AnyRole = keyof typeof ROLES;
export type OptionalRole = {
  [R in AnyRole]: (typeof ROLES)[R] extends { optional: true } ? R : never;
}[AnyRole];
/** A role every Theme shows: one its file leaves out is filled in from Paper or Carbon. */
export type Role = Exclude<AnyRole, OptionalRole>;

/** What `role` is, with every field there to read. */
export const specOf = (role: AnyRole): Spec => ROLES[role];

export const ALL_ROLES = Object.keys(ROLES) as AnyRole[];
export const REQUIRED_ROLES = ALL_ROLES.filter((r): r is Role => !specOf(r).optional);
export const OPTIONAL_ROLES = ALL_ROLES.filter((r): r is OptionalRole => !!specOf(r).optional);
/** The code roles. One a Theme leaves out shows that kind of token in greys. */
export const CODE_ROLES = OPTIONAL_ROLES.filter((r) => specOf(r).code);

/** The CSS variable a role is set as on the page: `textMuted` is `--text-muted`. */
export const variable = (role: string) =>
  `--${role.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
