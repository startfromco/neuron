import { redoDepth, undoDepth } from '@codemirror/commands';
import { type EditorState } from '@codemirror/state';
import { movedPath } from '../shared/links';
import { bodyStart, readMode, toggleReadMode } from './livePreview';
import { findIn, setSearch } from './searchInNote';

/** Default total text length of clean inactive Open notes kept as full EditorStates. */
export const CLEAN_CHARS = 256 * 1024;

/** What is kept for an Open note whose EditorState was dropped to free memory. */
type Place = {
  anchor: number;
  head: number;
  scrollTop: number;
  read: boolean;
  search: string | null;
};

export type NoteStatesOptions = {
  /** Max total document length of clean inactive Open notes kept as full EditorStates. */
  maxCleanChars?: number;
  /** Whether the Note at `path` must keep its full EditorState (showing in a Pane, unwritten or being written). */
  pinned: (path: string) => boolean;
  /** Whether the Note at `path` has unsaved changes. */
  dirty: (path: string, state: EditorState) => boolean;
  /** Called once an Open note's full EditorState is dropped (evicted or closed), with its document length in characters. */
  onEvict?: (path: string, chars: number) => void;
};

/**
 * Each Open note's CodeMirror EditorState while its Tab is open. Active, unsaved and edited Notes
 * (any with undo or redo history) always keep their full state; clean inactive Notes beyond
 * `maxCleanChars` drop their state and keep only cursor, scroll, Read mode and Search in Note,
 * reading their file again when shown.
 */
export function noteStates({
  maxCleanChars = CLEAN_CHARS,
  pinned,
  dirty,
  onEvict = () => {},
}: NoteStatesOptions) {
  /** Full EditorStates, ordered oldest-used to most-recently-used. */
  const states = new Map<string, EditorState>();
  /** Lightweight place kept for clean inactive Notes whose EditorState was dropped. */
  const places = new Map<string, Place>();
  /** Last known scroll position for each Open note, kept or evicted. */
  const scrolls = new Map<string, number>();

  const canEvict = (path: string, state: EditorState) =>
    !pinned(path) && !dirty(path, state) && undoDepth(state) === 0 && redoDepth(state) === 0;

  function dropToPlace(path: string, state: EditorState) {
    const chars = state.doc.length;
    const { anchor, head } = state.selection.main;
    places.set(path, {
      anchor,
      head,
      scrollTop: scrolls.get(path) ?? 0,
      read: state.field(readMode, false) ?? false,
      search: findIn(state)?.query ?? null,
    });
    states.delete(path);
    onEvict(path, chars);
  }

  function evict() {
    // Any single clean inactive Note larger than the whole budget is dropped first without pushing out smaller recent ones.
    let cleanChars = 0;
    const clean: [string, EditorState][] = [];
    for (const [path, state] of [...states]) {
      if (!canEvict(path, state)) continue;
      if (state.doc.length > maxCleanChars) {
        dropToPlace(path, state);
        continue;
      }
      cleanChars += state.doc.length;
      clean.push([path, state]);
    }
    for (const [path, state] of clean) {
      if (cleanChars <= maxCleanChars) break;
      cleanChars -= state.doc.length;
      dropToPlace(path, state);
    }
  }

  function set(path: string, state: EditorState, scrollTop?: number) {
    states.delete(path);
    states.set(path, state);
    places.delete(path);
    if (scrollTop !== undefined) scrolls.set(path, scrollTop);
  }

  return {
    get: (path: string) => states.get(path),
    set,
    /** Records `state` and `scrollTop` as the Editor leaves `path`, then trims clean inactive states to budget. */
    leave(path: string, state: EditorState, scrollTop = 0) {
      scrolls.set(path, scrollTop);
      set(path, state);
      evict();
    },
    /** Last scroll position for `path`, or 0 when never left. */
    scrollOf: (path: string) => places.get(path)?.scrollTop ?? scrolls.get(path) ?? 0,
    /**
     * Applies any saved place for `path` (clamped cursor, Read mode, Search in Note) onto a freshly
     * read `fresh` state, keeps it, and returns the state and scroll position to restore.
     */
    restore(path: string, fresh: EditorState, readOnly = false) {
      const place = places.get(path);
      places.delete(path);
      let state = fresh;
      const body = state.field(bodyStart, false) ?? 0;
      const clamp = (pos: number) => Math.max(body, Math.min(pos, state.doc.length));
      if (place) {
        const effects = [];
        const wantRead = readOnly || place.read;
        if (wantRead !== (state.field(readMode, false) ?? false))
          effects.push(toggleReadMode.of(null));
        if (place.search !== null) effects.push(setSearch.of(place.search));
        state = state.update({
          selection: { anchor: clamp(place.anchor), head: clamp(place.head) },
          effects,
          filter: false,
        }).state;
      } else if (readOnly && !(state.field(readMode, false) ?? false)) {
        state = state.update({ effects: toggleReadMode.of(null) }).state;
      }
      set(path, state);
      return { state, scrollTop: place?.scrollTop ?? scrolls.get(path) ?? 0 };
    },
    evict,
    delete(path: string) {
      states.delete(path);
      places.delete(path);
      scrolls.delete(path);
    },
    /** Closes Search in Note on `path`, whether its full EditorState is kept or evicted. */
    clearSearch(path: string) {
      const kept = states.get(path);
      if (kept && findIn(kept)) set(path, kept.update({ effects: setSearch.of(null) }).state);
      const place = places.get(path);
      if (place) place.search = null;
    },
    /** Follows a rename or move from `from` to `to`, for `from` itself and any Note under it. */
    moved(from: string, to: string) {
      if (from === to) return;
      const maps = [states, places, scrolls] as const;
      const overwritten = new Set<string>([to]);
      for (const map of maps)
        for (const path of map.keys()) {
          const now = movedPath(path, from, to);
          if (now !== path) overwritten.add(now);
        }
      for (const map of maps as readonly Map<string, unknown>[]) {
        const moved: [string, unknown][] = [];
        for (const [path, value] of [...map]) {
          const now = movedPath(path, from, to);
          if (now === path) continue;
          map.delete(path);
          moved.push([now, value]);
        }
        for (const dst of overwritten) map.delete(dst);
        for (const [now, value] of moved) map.set(now, value);
      }
    },
    /** Drops every Note not in `openTabs`, letting autosave drop their baselines too. */
    prune(openTabs: readonly string[]) {
      const open = new Set(openTabs);
      const gone = new Set<string>();
      for (const path of states.keys()) if (!open.has(path)) gone.add(path);
      for (const path of places.keys()) if (!open.has(path)) gone.add(path);
      for (const path of scrolls.keys()) if (!open.has(path)) gone.add(path);
      for (const path of gone) {
        const chars = states.get(path)?.doc.length ?? 0;
        states.delete(path);
        places.delete(path);
        scrolls.delete(path);
        onEvict(path, chars);
      }
    },
  };
}

export type NoteStates = ReturnType<typeof noteStates>;
