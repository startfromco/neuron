/**
 * The Open todos (GLOSSARY.md): each one's Tasks as they show, and the changes made since it was
 * opened, to undo. One Todo may show in both Panes; both read it here, so they never differ.
 */
import { movedPath } from '../shared/links';
import { readTodo, taskIn, writeTodo, type Todo } from '../shared/todo';

const EMPTY: Todo = { tags: [], bookmark: false, tasks: [] };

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
  /** The Todo before each change since it was opened, oldest first, and those undone, latest first. */
  past: readonly Todo[];
  future: readonly Todo[];
};

/** The Open todos of one window. `edited` is told the file to write after each change, undo and redo. */
export function openTodos(edited: (path: string, text: string) => void) {
  const open = new Map<string, OpenTodo>();
  const listeners = new Map<string, Set<() => void>>();
  let openings = 0;
  const put = (path: string, next: OpenTodo) => {
    open.set(path, next);
    for (const listener of listeners.get(path) ?? []) listener();
  };
  /** The Todo at `path` becomes `todo` by a person's doing: it shows, and its file is to be written. */
  const set = (path: string, next: OpenTodo) => {
    put(path, next);
    edited(path, writeTodo(next.todo));
    return true;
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
    /** `text` is what the file at `path` holds, as just read or as Neuron wrote it: it shows, and undo starts afresh. */
    loaded(path: string, text: string) {
      const read = readTodo(text);
      put(path, {
        opening: open.get(path)?.opening ?? ++openings,
        todo: read.todo ?? EMPTY,
        fault: read.fault ?? null,
        past: [],
        future: [],
      });
    },
    /** The file `path` holds now, as Neuron would write it. */
    text: (path: string) => writeTodo(open.get(path)?.todo ?? EMPTY),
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
        put(now, todo);
      }
    },
    /** The Todo at `path` was closed: it and its undo are let go. */
    closed: (path: string) => void open.delete(path),
  };
}

export type OpenTodos = ReturnType<typeof openTodos>;
