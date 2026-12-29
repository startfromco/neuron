/**
 * The Open todos (GLOSSARY.md): each one's Tasks as they show, and the changes made since it was
 * opened, to undo. One Todo may show in both Panes; both read it here, so they never differ.
 */
import { movedPath } from '../shared/links';
import { EMPTY_TODO, readTodo, taskIn, writeTodo, type Todo } from '../shared/todo';

/** A Todo's file as the saver keeps it: compared and written as its text. */
export const fileOf = (text: string) => ({ key: text, toString: () => text });

/** Six letters and digits, as no `taken` entry has for an id. */
function newId(taken: readonly { id: string }[], random: () => number): string {
  for (;;) {
    const id = random().toString(36).slice(2, 8).padEnd(6, '0');
    if (!taken.some((entry) => entry.id === id)) return id;
  }
}
/** An id for a new Task of `todo`. */
export const taskId = (todo: Todo, random: () => number = Math.random) => newId(todo.tasks, random);
/** An id for a new Subtask of `todo`'s Task `task`. */
export const subtaskId = (todo: Todo, task: string, random: () => number = Math.random) =>
  newId(taskIn(todo, task)?.subtasks ?? [], random);

/** An Open todo as it shows. A new object after each change, so a View can tell by identity. */
export type OpenTodo = {
  /**
   * This opening of the Todo, the same through every change and rename: a View showing another one
   * starts afresh, though a copy's Tasks have the same ids.
   */
  opening: number;
  todo: Todo;
  /** `locked`: the file failed its check, so nothing in it can change; `unreadable`: it is not JSON at all. */
  fault: 'locked' | 'unreadable' | null;
  /** Read mode (spec section 27): existing Todos open in it, New Todos in Edit mode. */
  read: boolean;
  /** The Todo before each change since it was opened, oldest first, and those undone, latest first. */
  past: readonly Todo[];
  future: readonly Todo[];
};

/** The Open todos of one window. `edited` is told the file to write after each change, undo and redo. */
export function openTodos(edited: (path: string, text: string) => void) {
  const open = new Map<string, OpenTodo>();
  const listeners = new Map<string, Set<() => void>>();
  const watchers = new Set<(path: string, was: string) => void>();
  const tell = (path: string, was = path) => {
    for (const watcher of watchers) watcher(path, was);
  };
  let openings = 0;
  /** `next` shows wherever the Todo at `path` does. */
  const show = (path: string, next: OpenTodo) => {
    open.set(path, next);
    for (const listener of listeners.get(path) ?? []) listener();
  };
  const put = (path: string, next: OpenTodo, was = path) => {
    show(path, next);
    tell(path, was);
  };
  /** The Todo at `path` becomes `todo` by a person's doing: it shows, and its file is to be written. */
  const set = (path: string, next: OpenTodo) => {
    put(path, next);
    edited(path, writeTodo(next.todo));
    return true;
  };

  /**
   * `text` is what the file at `path` holds, as just read or as Neuron wrote it: it shows, and undo
   * starts afresh. An already-open Todo keeps its Read/Edit mode; a newly opened one starts in
   * `read` (Read mode by default).
   */
  const loaded = (path: string, text: string, read?: boolean) => {
    const got = readTodo(text);
    put(path, {
      opening: open.get(path)?.opening ?? ++openings,
      todo: got.todo ?? EMPTY_TODO,
      fault: got.fault ?? null,
      read: open.get(path)?.read ?? read ?? true,
      past: [],
      future: [],
    });
  };

  return {
    get: (path: string): OpenTodo | undefined => open.get(path),
    /** Where the Todo of this opening is by now; undefined once it was closed. */
    pathOf: (opening: number) => [...open].find(([, todo]) => todo.opening === opening)?.[0],
    /** The paths of the Open todos held. */
    paths: () => [...open.keys()],
    /** Calls `listener` whenever the Todo at `path` shows differently. Returns a function that stops it. */
    subscribe(path: string, listener: () => void) {
      const set = listeners.get(path) ?? new Set();
      listeners.set(path, set.add(listener));
      return () => void set.delete(listener);
    },
    /** Calls `watcher` whenever any Open todo shows differently, moves from `was` to `path`, or is let go. Returns a function that stops it. */
    watch(watcher: (path: string, was: string) => void) {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
    loaded,
    /**
     * Main wrote `text` over `was` for an action of its own on the Todo: its Bookmark, or the date it
     * was trashed. As in a Note, undo here is not for that, and still takes back every change made
     * before it. A change made while main wrote stays, and is to be written. A file that had changed
     * in any other way shows as it is, as one just loaded.
     */
    rewritten(path: string, text: string, was: string | undefined) {
      const now = open.get(path);
      const { todo, fault } = readTodo(text);
      const before = was === undefined ? undefined : readTodo(was);
      if (!now || now.fault || !todo || fault || !before?.todo || before.fault)
        return loaded(path, text);
      const { bookmark, trashed } = todo;
      const withMains = (step: Todo): Todo => ({ ...step, bookmark, trashed }); // undefined is left out of the file
      if (writeTodo(withMains(before.todo)) !== writeTodo(todo)) return loaded(path, text);
      const past = now.past.map(withMains);
      const next = withMains(now.todo);
      const future = now.future.map(withMains);
      // A step that changed only the Bookmark is none now: undoing it would do nothing.
      const differ = (a: Todo, b: Todo) => a.tasks !== b.tasks || a.tags !== b.tags;
      put(path, {
        ...now,
        todo: next,
        past: past.filter((step, i) => differ(step, past[i + 1] ?? next)),
        future: future.filter((step, i) => differ(step, future[i - 1] ?? next)),
      });
      if (writeTodo(next) !== writeTodo(todo)) edited(path, writeTodo(next));
    },
    /** The file `path` holds now, as Neuron would write it. */
    text: (path: string) => writeTodo(open.get(path)?.todo ?? EMPTY_TODO),
    /**
     * Changes the Todo at `path` with `change`. Says whether it changed: a Todo whose file failed
     * its check never does, and a change that gives back the same Todo is none.
     */
    change(path: string, change: (todo: Todo) => Todo): boolean {
      const now = open.get(path);
      if (!now || now.fault) return false;
      const todo = change(now.todo);
      if (todo === now.todo) return false;
      return set(path, { ...now, todo, past: [...now.past, now.todo], future: [] });
    },
    /** Switches the Todo at `path` between Read mode and Edit mode; false when it is not open or failed its check. */
    setRead(path: string, read: boolean): boolean {
      const now = open.get(path);
      if (!now || now.fault || now.read === read) return false;
      show(path, { ...now, read }); // no Task changed, so the watchers are not told
      return true;
    },
    /** Takes back the last change; false when there is none. */
    undo(path: string): boolean {
      const now = open.get(path);
      const todo = now?.past.at(-1);
      if (!now || !todo) return false;
      return set(path, {
        ...now,
        todo,
        past: now.past.slice(0, -1),
        future: [now.todo, ...now.future],
      });
    },
    /** Puts back the change last undone; false when there is none. */
    redo(path: string): boolean {
      const now = open.get(path);
      const todo = now?.future[0];
      if (!now || !todo) return false;
      return set(path, {
        ...now,
        todo,
        past: [...now.past, now.todo],
        future: now.future.slice(1),
      });
    },
    /** `from` was renamed or moved to `to`: an Open todo at it or under it follows, its undo with it. */
    moved(from: string, to: string) {
      for (const [path, todo] of [...open]) {
        const now = movedPath(path, from, to);
        if (now === path) continue;
        open.delete(path);
        put(now, todo, path);
      }
    },
    /** The Todo at `path` was closed: it and its undo are let go. */
    closed(path: string) {
      if (open.delete(path)) tell(path);
    },
  };
}

export type OpenTodos = ReturnType<typeof openTodos>;
