import { stamp } from '../shared/frontmatter';

/** The Frontmatter a new Note is written with: `created` as local date, time and offset (spec section 5). */
export const created = (d: Date) => `---\ncreated: ${stamp(d)}\n---\n`;
