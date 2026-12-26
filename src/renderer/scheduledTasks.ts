/**
 * The Notebook's Scheduled tasks as this window knows them (spec section 7): what the Notebook index
 * has, and over it each Open todo as it shows, so a change here is listed before it is saved.
 */
import { isTodo } from '../shared/notebook';
import { readTodo, scheduledIn, type ScheduledTodos } from '../shared/todo';
import type { autosave } from './autosave';
import type { OpenTodos } from './todos';

export function scheduledTasks({
  todos,
  saver,
  read,
}: {
  todos: OpenTodos;
  saver: ReturnType<typeof autosave>;
  /** The Scheduled tasks of the Todos, as the Notebook index has them. */
  read: () => Promise<ScheduledTodos>;
}) {
  let indexed: ScheduledTodos | null = null;
  let shown: ScheduledTodos | null = null;
  let key = '';
  const listeners = new Set<() => void>();
  /** Reads of the index asked for so far, and the latest one shown. */
  let asked = 0;
  let answered = 0;

  function show() {
    if (!indexed) return;
    const next: ScheduledTodos['tasks'] = { ...indexed.tasks };
    // One closed with changes the saver still holds, as after a save that failed: the file is behind.
    for (const path of saver.pendingPaths())
      if (isTodo(path)) next[path] = scheduledIn(readTodo(saver.unsaved(path)!));
    for (const path of todos.paths()) {
      const { todo, fault } = todos.get(path)!;
      next[path] = scheduledIn({ todo, fault: fault ?? undefined });
    }
    for (const [path, tasks] of Object.entries(next)) if (!tasks.length) delete next[path];
    const nextKey = JSON.stringify(next);
    if (shown && nextKey === key && shown.complete === indexed.complete) return;
    key = nextKey;
    shown = { tasks: next, complete: indexed.complete };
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
    if (indexed && was !== path) delete indexed.tasks[was];
    // Let go: what it held stays listed until the index, asked now, has what was saved of it.
    if (todos.get(path)) show();
    else load();
  });

  return {
    load,
    /** Null until the index has answered once. The same object until it changes. */
    get: () => shown,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type ScheduledTasks = ReturnType<typeof scheduledTasks>;
