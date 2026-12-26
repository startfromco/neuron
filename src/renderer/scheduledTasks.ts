/**
 * The Notebook's Scheduled tasks as this window knows them (spec section 7): what the Notebook index
 * has, and over it each Open todo as it shows, so a change here is listed before it is saved.
 */
import { isTodo } from '../shared/notebook';
import { readTodo, scheduledIn, type Scheduled } from '../shared/todo';
import type { autosave } from './autosave';
import type { OpenTodos } from './todos';

type ByTodo = Readonly<Record<string, readonly Scheduled[]>>;

export function scheduledTasks({
  todos,
  saver,
  read,
}: {
  todos: OpenTodos;
  saver: ReturnType<typeof autosave>;
  /** The Scheduled tasks of each Todo by path, as the Notebook index has them. */
  read: () => Promise<Record<string, Scheduled[]>>;
}) {
  let indexed: Record<string, Scheduled[]> | null = null;
  let shown: ByTodo | null = null;
  let key = '';
  const listeners = new Set<() => void>();
  /** Reads of the index asked for so far, and the latest one shown. */
  let asked = 0;
  let answered = 0;

  function show() {
    if (!indexed) return;
    const next: Record<string, Scheduled[]> = { ...indexed };
    // One closed with changes the saver still holds, as after a save that failed: the file is behind.
    for (const path of saver.pendingPaths())
      if (isTodo(path)) next[path] = scheduledIn(readTodo(saver.unsaved(path)!));
    for (const path of todos.paths()) {
      const { todo, fault } = todos.get(path)!;
      next[path] = scheduledIn({ todo, fault: fault ?? undefined });
    }
    for (const [path, tasks] of Object.entries(next)) if (!tasks.length) delete next[path];
    const nextKey = JSON.stringify(next);
    if (shown && nextKey === key) return;
    key = nextKey;
    shown = next;
    for (const listener of listeners) listener();
  }

  /** Asks the index again. Its answers may cross: none goes back behind a later one. */
  function load() {
    const ask = ++asked;
    void read().then(
      (answer) => {
        if (ask < answered) return;
        answered = ask;
        indexed = answer;
        show();
      },
      () => {}, // what is listed stays; the next change asks again
    );
  }

  todos.watch((path, was) => {
    if (indexed && was !== path) delete indexed[was];
    // Let go: what it held stays listed until the index, asked now, has what was saved of it.
    if (todos.get(path)) show();
    else load();
  });

  return {
    load,
    /** By the path of their Todo; null until the index has answered once. The same object until it changes. */
    get: () => shown,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type ScheduledTasks = ReturnType<typeof scheduledTasks>;
