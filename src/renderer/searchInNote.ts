import { Facet, StateEffect, StateField, type EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { Decoration, EditorView, keymap } from '@codemirror/view';
import { hiddenRanges } from './livePreview';

type Match = { from: number; to: number };
/** Search in Note for one Note: the query, its matches, and which one is current. Null when closed. */
export type Found = { query: string; matches: Match[]; current: number } | null;

/** Opens Search in Note with a query, or closes it with null. */
export const setSearch = StateEffect.define<string | null>();
/** Steps to the next (1) or previous (-1) match, wrapping round. */
export const stepSearch = StateEffect.define<1 | -1>();

/** Whether matching first finishes the parse (if quick), so matches in hidden marks are skipped; the Peek turns it off for long Notes. */
export const finishParse = Facet.define<boolean, boolean>({ combine: (on) => on.every(Boolean) });

/** `ranges` in order, with those that touch or overlap joined into one. */
function joined(ranges: readonly Match[]): Match[] {
  const out: Match[] = [];
  for (const { from, to } of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && from <= last.to) last.to = Math.max(last.to, to);
    else out.push({ from, to });
  }
  return out;
}

/** The `matches`, in order, that no `hidden` range overlaps. One pass over both, however many of each. */
export function visible(matches: readonly Match[], hidden: readonly Match[]): Match[] {
  const ranges = joined(hidden);
  let i = 0;
  return matches.filter((m) => {
    while (i < ranges.length && ranges[i]!.to <= m.from) i++;
    return i === ranges.length || ranges[i]!.from >= m.to;
  });
}

function matchesOf(state: EditorState, query: string): Match[] {
  if (!query) return [];
  const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  // Marks come from the parse, so finish it if quick. The state itself still holds the one it was made with.
  const whole = state.facet(finishParse) ? ensureSyntaxTree(state, state.doc.length, 200) : null;
  const found = Array.from(state.doc.toString().matchAll(re), (m) => ({
    from: m.index,
    to: m.index + m[0].length,
  }));
  return visible(found, hiddenRanges(state, whole ?? undefined));
}

/** The first match at or after `pos`, else the first. */
const from = (matches: Match[], pos: number) =>
  Math.max(
    0,
    matches.findIndex((m) => m.from >= pos),
  );

const field = StateField.define<Found>({
  create: () => null,
  update(found, tr) {
    for (const e of tr.effects) {
      if (e.is(setSearch)) {
        if (e.value === null) found = null;
        else {
          const matches = matchesOf(tr.state, e.value);
          found = { query: e.value, matches, current: from(matches, tr.state.selection.main.from) };
        }
      } else if (e.is(stepSearch) && found?.matches.length) {
        const n = found.matches.length;
        found = { ...found, current: (found.current + e.value + n) % n };
      }
    }
    if (found && tr.docChanged && !tr.effects.some((e) => e.is(setSearch))) {
      const was = found.matches[found.current];
      const matches = matchesOf(tr.state, found.query);
      found = { ...found, matches, current: from(matches, was ? tr.changes.mapPos(was.from) : 0) };
    }
    return found;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (found) =>
      found
        ? Decoration.set(
            found.matches.map((m, i) =>
              (i === found.current ? current : match).range(m.from, m.to),
            ),
          )
        : Decoration.none,
    ),
});

const match = Decoration.mark({ class: 'cm-search-match' });
const current = Decoration.mark({ class: 'cm-search-match cm-search-current' });

export const findIn = (state: EditorState) => state.field(field, false) ?? null;

export const searchInNote = [
  field,
  // In the text, Esc closes Search in Note first; the next Esc puts the Note away.
  keymap.of([
    {
      key: 'Escape',
      run: (view) => !!findIn(view.state) && (view.dispatch({ effects: setSearch.of(null) }), true),
    },
  ]),
  EditorView.theme({
    '.cm-search-match': { background: 'var(--search-match)', borderRadius: '2px' },
    // `text`, whatever the match sits in: faint marks and code colours are too close to the tint.
    // `&.cm-editor` outranks the colours the marks and the code's tokens set on themselves.
    '&.cm-editor .cm-search-match, &.cm-editor .cm-search-match *': { color: 'var(--text)' },
    '.cm-search-current': { outline: '1.5px solid var(--text)' },
  }),
];

/** Applies a Search in Note effect, then selects the current match and scrolls it into view. */
export function goSearch(view: EditorView, effect: StateEffect<unknown>) {
  view.dispatch({ effects: effect });
  goCurrent(view);
}

/** Selects the current match and scrolls it into view. */
export function goCurrent(view: EditorView) {
  const found = findIn(view.state);
  const m = found?.matches[found.current];
  if (m)
    view.dispatch({
      selection: { anchor: m.from, head: m.to },
      effects: EditorView.scrollIntoView(m.from, { y: 'center' }),
    });
}
