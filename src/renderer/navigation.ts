/**
 * The navigation model (spec section 7), ported from the `reduce` in
 * prototypes/navigation-model.html. Pure: the window renders whatever it returns.
 */

import { movedPath } from '../shared/links';

/** The bottom View of the Pane. Favourites joins it with its ticket. */
export type View = 'explorer' | 'archive';

export type Navigation = {
  base: View;
  /** Open notes by path, in the order they were opened: the Tab list. */
  tabs: string[];
  /** Index into `tabs` of the Note showing in the Editor, or null when `base` shows. */
  active: number | null;
  /** The row selected in the Explorer, by path; null is the Notebook root. */
  selected: string | null;
  /** The Settings View shows over the rest of the Pane. */
  settings: boolean;
  /** A new Note not yet written: it vanishes with its Tab once it stops showing. */
  fresh: string | null;
  /** Search is open on top of whatever shows. */
  search: boolean;
  /** What is typed in Search; kept while it is closed by its icon, cleared by Esc. */
  query: string;
  /** The Note showing was opened from Search: Esc and Close return to the results. */
  fromSearch: boolean;
};

export type Action =
  | { type: 'open'; path: string }
  /** Enter or a click on a Search result. */
  | { type: 'openResult'; path: string }
  | { type: 'select'; path: string | null }
  /** Command+1 to 9 and clicking a Tab: `n` counts from 1. */
  | { type: 'switchTo'; n: number }
  /** Control+Tab is 1, Control+Shift+Tab is -1. */
  | { type: 'step'; by: 1 | -1 }
  | { type: 'esc' }
  /** Command+W: close the Note that shows. */
  | { type: 'close' }
  /** The control on a Tab, or a Note that can no longer be read. */
  | { type: 'closeTab'; path: string }
  /** Close every Tab but the one that shows. */
  | { type: 'closeOthers' }
  | { type: 'icon'; view: View | 'search' }
  /** Command+Shift+F. */
  | { type: 'search' }
  | { type: 'query'; text: string }
  /** Command+, or the Avatar menu's Settings item. */
  | { type: 'settings' }

  /** New Note: a Tab for `path`, not yet on disk. */
  | { type: 'new'; path: string }
  /** The new Note was typed into, so it is being written and stays. */
  | { type: 'keep'; path: string }
  /** The new Note was written at `to`. */
  | { type: 'created'; from: string; to: string }
  /** A Note or Folder was renamed or moved, by Neuron or outside it: everything under it moves too. */
  | { type: 'moved'; from: string; to: string }
  /** A Note or Folder left the Notebook (archived or trashed): its Tabs close, and if one showed the Explorer shows. */
  | { type: 'gone'; path: string };

/** The state at launch: the saved Tabs and selection, with the Explorer showing. */
export const restore = (tabs: string[], selected: string | null): Navigation => ({
  base: 'explorer',
  tabs,
  active: null,
  selected,
  settings: false,
  fresh: null,
  search: false,
  query: '',
  fromSearch: false,
});

// Leave the Editor for the View the Note was opened from: Search as it was left, or the bottom View with its row selected.
const putAway = (s: Navigation, path: string): Navigation =>
  s.fromSearch
    ? { ...s, active: null, search: true, fromSearch: false }
    : { ...s, active: null, selected: path };

export function reduce(s: Navigation, a: Action): Navigation {
  // Settings is the top layer: Esc peels it alone, anything else leaves it and carries on.
  if (s.settings && a.type !== 'settings') {
    if (a.type === 'esc') return { ...s, settings: false };
    s = { ...s, settings: false };
  }
  const next = step(s, a);
  const { fresh, active, tabs } = next;
  if (fresh === null || (active !== null && tabs[active] === fresh)) return next;
  // The new Note stopped showing untyped: it vanishes, and the selection stays where it was.
  const i = tabs.indexOf(fresh);
  return {
    ...next,
    tabs: tabs.filter((t) => t !== fresh),
    active: active !== null && active > i ? active - 1 : active,
    selected: next.selected === fresh ? s.selected : next.selected,
    fresh: null,
  };
}

function step(s: Navigation, a: Action): Navigation {
  switch (a.type) {
    case 'settings':
      return { ...s, settings: true };
    case 'new': {
      const tabs = [...s.tabs.filter((t) => t !== s.fresh), a.path];
      return { ...s, tabs, active: tabs.length - 1, fresh: a.path, search: false };
    }
    case 'keep':
      return s.fresh === a.path ? { ...s, fresh: null } : s;
    case 'created':
      return { ...s, tabs: s.tabs.map((t) => (t === a.from ? a.to : t)), selected: a.to };
    case 'moved': {
      const move = (p: string) => movedPath(p, a.from, a.to);
      return {
        ...s,
        tabs: s.tabs.map(move),
        selected: s.selected === null ? null : move(s.selected),
        fresh: s.fresh === null ? null : move(s.fresh),
      };
    }
    case 'gone': {
      const left = (p: string) => movedPath(p, a.path, '\0') !== p;
      const showing = s.active === null ? null : s.tabs[s.active]!;
      const tabs = s.tabs.filter((t) => !left(t));
      if (showing === null || !left(showing))
        return { ...s, tabs, active: showing === null ? null : tabs.indexOf(showing) };
      return {
        ...s,
        tabs,
        active: null,
        base: 'explorer',
        search: false,
        fromSearch: false,
        selected: a.path,
      };
    }
    case 'open': {
      const tabs = s.tabs.includes(a.path) ? s.tabs : [...s.tabs, a.path];
      return { ...s, tabs, active: tabs.indexOf(a.path), search: false, fromSearch: false };
    }
    case 'openResult':
      return { ...reduce(s, { type: 'open', path: a.path }), fromSearch: true };
    case 'select':
      return { ...s, selected: a.path };
    case 'switchTo':
      return a.n >= 1 && a.n <= s.tabs.length
        ? { ...s, active: a.n - 1, search: false, fromSearch: false }
        : s;
    case 'step': {
      const n = s.tabs.length;
      if (!n) return s;
      const from = s.active ?? (a.by === 1 ? -1 : n);
      return { ...s, active: (from + a.by + n) % n, search: false, fromSearch: false };
    }
    case 'esc':
      // The query is gone, so a Note opened from it is put away to the Explorer.
      if (s.search) return { ...s, search: false, query: '', fromSearch: false };
      return s.active === null ? s : putAway(s, s.tabs[s.active]!);
    case 'close': {
      if (s.active === null || s.search) return s;
      const path = s.tabs[s.active]!;
      return putAway({ ...s, tabs: s.tabs.filter((t) => t !== path) }, path);
    }
    case 'closeTab': {
      const i = s.tabs.indexOf(a.path);
      if (i === -1) return s;
      if (i === s.active) return step(s, { type: 'close' });
      const tabs = s.tabs.filter((t) => t !== a.path);
      const active = s.active !== null && i < s.active ? s.active - 1 : s.active;
      return { ...s, tabs, active };
    }
    case 'closeOthers':
      return s.active === null ? s : { ...s, tabs: [s.tabs[s.active]!], active: 0 };
    case 'icon':
      if (a.view === 'search') return { ...s, search: !s.search };
      if (s.active !== null)
        return putAway({ ...s, base: a.view, search: false, fromSearch: false }, s.tabs[s.active]!);
      if (s.search) return { ...s, search: false, base: a.view };
      return s.base === a.view ? { ...s, selected: null } : { ...s, base: a.view };
    case 'search':
      return { ...s, search: true };
    case 'query':
      return { ...s, query: a.text };
  }
}

/** A Note's Title: its filename without the extension. */
export const titleOf = (path: string) => path.slice(path.lastIndexOf('/') + 1, -'.md'.length);
