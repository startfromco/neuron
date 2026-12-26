/**
 * The navigation model (spec section 7), ported from the `reduce` in
 * prototypes/navigation-model.html. Pure: the window renders whatever it returns.
 */

import { movedPath } from '../shared/links';
import { isDrawing } from '../shared/notebook';

/** The bottom View of the Pane: the Explorer, or Bookmarks, the Archive or the Trash in its place. */
export type View = 'explorer' | 'bookmarks' | 'attachments' | 'archive' | 'trash';

export type Navigation = {
  base: View;
  /** Open notes by path, in the order they were opened: the Tab list, drawn and numbered the other way, newest at the top. */
  tabs: string[];
  /** Index into `tabs` of the Note showing in the Editor, or null when `base` shows. */
  active: number | null;
  /** The row selected in the Explorer, by path; null is the Notebook root. */
  selected: string | null;
  /** The Selection, when several rows are selected together; empty when `selected` stands alone. Only `selected` is saved. */
  paths: string[];
  /** Where a ⇧ range starts in the Explorer; null is the current row. */
  anchor: string | null;
  /** The row selected in Bookmarks, by path. */
  selectedBookmark: string | null;
  /** Settings, or the Themes screen in its place, shows over the rest of the Pane. */
  settings: 'settings' | 'themes' | null;
  /** A new Note or Drawing not yet written: it vanishes with its Tab once it stops showing. */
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
  /** `paths` and `anchor` come with a Selection of several; left out, `path` is selected alone. */
  | { type: 'select'; path: string | null; paths?: string[]; anchor?: string }
  /** Command+1 to 9 and clicking a Tab: `n` counts from 1, the newest Tab at the top of the list. */
  | { type: 'switchTo'; n: number }
  /** Control+Tab is 1, down the list to older Tabs; Control+Shift+Tab is -1, up it. */
  | { type: 'step'; by: 1 | -1 }
  | { type: 'esc' }
  /** Command+W: close the Note that shows. */
  | { type: 'close' }
  /** The control on a Tab, or a Note that can no longer be read. */
  | { type: 'closeTab'; path: string }
  /** Close every Tab but the one that shows. */
  | { type: 'closeOthers' }
  | { type: 'icon'; view: View | 'search' }
  /** Command+Shift+P. */
  | { type: 'search' }
  | { type: 'query'; text: string }
  /** Command+, or the Right sidebar's Settings row; with `themes`, the Themes screen. */
  | { type: 'settings'; themes?: true }

  /** New Note or New Drawing: a Tab for `path`, not yet on disk. */
  | { type: 'new'; path: string }
  /** The new Note was typed into or the new Drawing drawn on, so it is being written and stays. */
  | { type: 'keep'; path: string }
  /** The new Note or Drawing was written at `to`. */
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
  paths: [],
  anchor: null,
  selectedBookmark: null,
  settings: null,
  fresh: null,
  search: false,
  query: '',
  fromSearch: false,
});

// Leave the Editor for the View the Note was opened from: Search as it was left, or the base View with its row selected.
const putAway = (s: Navigation, path: string, base = s.base): Navigation =>
  s.fromSearch
    ? { ...s, active: null, search: true, fromSearch: false }
    : { ...s, active: null, base, ...pick(base, path) };

/** Selects `path` in the base View `base`. */
const pick = (
  base: View,
  path: string | null,
  paths: string[] = [],
  anchor: string | null = null,
) => (base === 'bookmarks' ? { selectedBookmark: path } : { selected: path, paths, anchor });

export function reduce(s: Navigation, a: Action): Navigation {
  // Settings is the top layer: Esc peels it alone, anything else leaves it and carries on.
  if (s.settings && a.type !== 'settings') {
    if (a.type === 'esc') return { ...s, settings: null };
    s = { ...s, settings: null };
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
    selectedBookmark: next.selectedBookmark === fresh ? s.selectedBookmark : next.selectedBookmark,
    fresh: null,
  };
}

function step(s: Navigation, a: Action): Navigation {
  switch (a.type) {
    case 'settings':
      return { ...s, settings: a.themes ? 'themes' : 'settings' };
    case 'new': {
      const tabs = [...s.tabs.filter((t) => t !== s.fresh), a.path];
      return { ...s, tabs, active: tabs.length - 1, fresh: a.path, search: false };
    }
    case 'keep':
      return s.fresh === a.path ? { ...s, fresh: null } : s;
    case 'created':
      return {
        ...s,
        tabs: s.tabs.map((t) => (t === a.from ? a.to : t)),
        fresh: s.fresh === a.from ? null : s.fresh,
        selected: a.to,
        paths: [],
        anchor: null,
      };
    case 'moved': {
      const move = (p: string) => movedPath(p, a.from, a.to);
      return {
        ...s,
        tabs: s.tabs.map(move),
        selected: s.selected === null ? null : move(s.selected),
        paths: s.paths.map(move),
        anchor: s.anchor === null ? null : move(s.anchor),
        selectedBookmark: s.selectedBookmark === null ? null : move(s.selectedBookmark),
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
        paths: [],
        anchor: null,
      };
    }
    case 'open': {
      const tabs = s.tabs.includes(a.path) ? s.tabs : [...s.tabs, a.path];
      return { ...s, tabs, active: tabs.indexOf(a.path), search: false, fromSearch: false };
    }
    case 'openResult':
      return { ...reduce(s, { type: 'open', path: a.path }), fromSearch: true };
    case 'select':
      return { ...s, ...pick(s.base, a.path, a.paths, a.anchor ?? null) };
    case 'switchTo':
      return a.n >= 1 && a.n <= s.tabs.length
        ? { ...s, active: s.tabs.length - a.n, search: false, fromSearch: false }
        : s;
    case 'step': {
      // Down the list is back through `tabs`; from no Tab, down starts at the top and up at the bottom.
      const n = s.tabs.length;
      if (!n) return s;
      const from = s.active ?? (a.by === 1 ? n : -1);
      return { ...s, active: (from - a.by + n) % n, search: false, fromSearch: false };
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
        return putAway({ ...s, search: false, fromSearch: false }, s.tabs[s.active]!, a.view);
      // The Selection of several belongs to the list it was made in.
      if (s.search) return { ...s, search: false, base: a.view, paths: [], anchor: null };
      return s.base === a.view
        ? { ...s, ...pick(a.view, null) }
        : { ...s, base: a.view, paths: [], anchor: null };
    case 'search':
      return { ...s, search: true };
    case 'query':
      return { ...s, query: a.text };
  }
}

/**
 * The Tabs to close to bring `tabs` down to `cap`: first in, first out, so the oldest opened (the
 * bottom of the list) first, however recently shown. A Tab in `keep` is never closed; the next one up closes instead.
 */
export function overCap(tabs: string[], keep: string[], cap: number): string[] {
  return tabs.filter((t) => !keep.includes(t)).slice(0, Math.max(0, tabs.length - cap));
}

/** A Note's Title: its filename without the extension. */

/**
 * Split view (spec section 15): one or two Panes, each running the navigation model by itself.
 * The Tab list is the window's: every Pane holds the same `tabs`, kept in step here.
 */
export type Panes = {
  panes: Navigation[];
  focus: number;
  /** The Note last opened beside Search: closing Search shows it. */
  opened?: string;
  /** The Split Search opened over: closing Search puts it back. */
  under?: Panes;
};

export type PaneAction =
  | Action
  /** Command+\: add a second Pane, or close the focused one. */
  | { type: 'split' }
  /** Command+Shift+\. */
  | { type: 'switchPane' }
  /** An action in Pane `pane` by a click there, which focuses it. */
  | { type: 'in'; pane: number; action: Action }
  /** Command+Enter: an action in the other Pane, added if need be, which takes focus. */
  | { type: 'beside'; action: Action };

export const panesOf = (nav: Navigation): Panes => ({ panes: [nav], focus: 0 });

/** `pane` with the window's new Tab list: it keeps its Note, or puts it away if its Tab closed. */
function follow(pane: Navigation, tabs: string[]): Navigation {
  if (pane.tabs === tabs) return pane;
  const path = pane.active === null ? null : pane.tabs[pane.active]!;
  if (path === null || tabs.includes(path))
    return { ...pane, tabs, active: path === null ? null : tabs.indexOf(path) };
  return { ...reduce(pane, { type: 'closeTab', path }), tabs };
}

/** Runs `a` in Pane `i`, which takes focus, and brings the other Pane in step. */
function inPane(w: Panes, i: number, a: Action): Panes {
  // Renames reach every Pane alike; a written new Note is selected only where it shows.
  if (a.type === 'moved' || a.type === 'created') {
    const panes = w.panes.map((p) =>
      a.type === 'created' && p.tabs[p.active ?? -1] === a.from
        ? reduce(p, a)
        : reduce(p, { type: 'moved', from: a.from, to: a.to }),
    );
    // The Split under Search is renamed too, so its Note comes back under its new name.
    const under = w.under && {
      ...w.under,
      panes: w.under.panes.map((p) => reduce(p, { type: 'moved', from: a.from, to: a.to })),
    };
    return { ...w, panes, under };
  }
  const pane = reduce(w.panes[i]!, a);
  const panes = w.panes.map((p, j) => (j === i ? pane : follow(p, pane.tabs)));
  return { ...w, panes, focus: i };
}

/** The Drawing on the Drawing board, if one shows: the active Tab of the only Pane (spec section 26). */
export const drawingOf = (w: Panes): string | null => {
  const p = w.panes[w.focus]!;
  const path = p.active === null || p.search || p.settings ? null : p.tabs[p.active]!;
  return isDrawing(path) ? path : null;
};

/** The window after `a`. A Drawing never shares the window: showing one in either Pane ends the Split. */
export function reducePanes(w: Panes, a: PaneAction): Panes {
  const next = reduceWindow(w, a);
  if (next.panes.length === 1) return next;
  const drawn = next.panes.findIndex((p) => isDrawing(p.active === null ? null : p.tabs[p.active]));
  if (drawn === -1) return next;
  // The Pane left behind puts its Note away first, so an untyped new Note vanishes.
  const left = reduce(next.panes[1 - drawn]!, { type: 'icon', view: 'explorer' });
  return { panes: [follow(next.panes[drawn]!, left.tabs)], focus: 0 };
}

/** Search shows the Peek in the other Pane (spec section 11), so it always opens in a Split. */
function reduceWindow(w: Panes, a: PaneAction): Panes {
  const at = w.panes.findIndex((p) => p.search);
  // Esc in the Note opened beside Search closes Search, as Esc in Search does.
  if (a.type === 'esc' && at !== -1 && at !== w.focus)
    return reducePanes(w, { type: 'in', pane: at, action: a });
  // Going to Search or Bookmarks ends the Split: the focused Pane fills the window first.
  const leaves =
    a.type === 'icon'
      ? a.view === 'bookmarks' || (a.view === 'search' && at === -1)
      : a.type === 'search' && at === -1;
  if (leaves && w.panes.length === 2) {
    // The Pane left behind puts its Note away first, so an untyped new Note vanishes.
    const left = reduce(w.panes[1 - w.focus]!, { type: 'icon', view: 'explorer' });
    const next = reducePanes({ panes: [follow(w.panes[w.focus]!, left.tabs)], focus: 0 }, a);
    return a.type === 'icon' && a.view === 'bookmarks'
      ? next
      : { ...next, under: { panes: w.panes, focus: w.focus } };
  }
  const next = reduceSplit(w, a);
  const opened = next.panes.findIndex((p, i) => p.search && !w.panes[i]?.search);
  if (next.panes.length === 1 && opened === 0) {
    const p = next.panes[0]!;
    return { panes: [p, restore(p.tabs, p.selected)], focus: 0 };
  }
  if (a.type === 'beside' && at !== -1) {
    const p = next.panes[next.focus]!;
    return p.active === null ? next : { ...next, opened: p.tabs[p.active]! };
  }
  const closed = next.panes.findIndex((p, i) => !p.search && w.panes[i]?.search);
  if (closed === -1 || next.panes.length === 1) return next;
  // Search closing ends its Split, keeping the Note last opened from it, else the one there before.
  let pane = next.panes[closed]!;
  if (pane.active === w.panes[closed]!.active && w.opened && pane.tabs.includes(w.opened))
    pane = { ...pane, active: pane.tabs.indexOf(w.opened) };
  // With no Note to go back to, Esc lands on the Explorer.
  if (a.type === 'esc' && pane.active === null) pane = { ...pane, base: 'explorer' };
  if (!w.under) return { panes: [pane], focus: 0 };
  // The Split Search opened over comes back, that Pane showing what Search left and the other following the Tab list.
  const { panes, focus } = w.under;
  return { panes: panes.map((p, i) => (i === focus ? pane : follow(p, pane.tabs))), focus };
}

function reduceSplit(w: Panes, a: PaneAction): Panes {
  switch (a.type) {
    case 'split': {
      const focused = w.panes[w.focus]!;
      if (w.panes.length === 1)
        return { panes: [focused, restore(focused.tabs, focused.selected)], focus: 1 };
      // Leaving the Pane puts its Note away first, so an untyped new Note vanishes.
      const left = reduce(focused, { type: 'icon', view: 'explorer' });
      return { panes: [follow(w.panes[1 - w.focus]!, left.tabs)], focus: 0 };
    }
    case 'switchPane':
      return w.panes.length === 1 ? w : { ...w, focus: 1 - w.focus };
    case 'in':
      return inPane(w, a.pane, a.action);
    case 'beside': {
      const split = w.panes.length === 1 ? reducePanes(w, { type: 'split' }) : w;
      // A Drawing never shares the window, so there is no other Pane: it opens in the only one.
      if (split.panes.length === 1) return inPane(split, 0, a.action);
      return inPane(split, w.panes.length === 1 ? 1 : 1 - w.focus, a.action);
    }
    default:
      return inPane(w, w.focus, a);
  }
}
