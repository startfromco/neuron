/**
 * Between the Open todos and their files (spec section 27): the one way the window reads a Todo's
 * file to change it, for its Task list, the Right sidebar and Toggle Bookmark alike.
 */
import { completedTasks, completeTask, taskIn, type Todo } from '../shared/todo';
import type { autosave } from './autosave';
import { fileOf, taskId, type OpenTodos } from './todos';

type Files = {
  todos: OpenTodos;
  saver: ReturnType<typeof autosave>;
  /** The file at a path, as main reads it. To change a Todo that is not open, only a text at hand will do: the rest rejects. */
  read: (path: string) => Promise<string>;
};

/**
 * Makes the Todo at `path` one of the Open todos, unless it is one: with its changes still to be
 * saved, if it has any, else as its file is. A read that a save overtook is read again, so nothing
 * older than the file is ever held. Rejects when the file cannot be read. A Todo no longer `wanted` by
 * then is not held.
 */
export async function loadTodo(
  { todos, saver, read }: Files,
  path: string,
  wanted: () => boolean = () => true,
): Promise<void> {
  while (wanted() && !todos.get(path)) {
    // The save that is out, or failed, still has these to write: the file is behind them.
    const unsaved = saver.unsaved(path);
    if (unsaved !== undefined) return todos.loaded(path, unsaved);
    const was = saver.text(path);
    const text = await read(path);
    if (!wanted() || todos.get(path)) return;
    if (saver.unsaved(path) !== undefined || saver.text(path) !== was) continue;
    todos.loaded(path, text);
    return saver.opened(path, fileOf(text));
  }
}

/**
 * Changes the Todo at `path` with `change`, Open or not, for what is not its Task list. In an Open
 * todo it is one more change to it, made before this returns, and autosaved. One not open is changed
 * and saved with no rename or move of it in between, and let go again unless `isOpen` by then. It is
 * read before that, so a slow read holds up no save, and again when Neuron changed the file meanwhile.
 * Resolves to the Todo as it is after, or undefined when it failed its check or cannot be read.
 */
export async function changeTodo(
  { isOpen, todos, saver, read }: Files & { isOpen: (path: string) => boolean },
  path: string,
  change: (todo: Todo) => Todo,
): Promise<Todo | undefined> {
  const changed = (at: string) => {
    todos.change(at, change);
    const now = todos.get(at)!;
    return now.fault ? undefined : { todo: now.todo, opening: now.opening };
  };
  if (todos.get(path)) return changed(path)?.todo;
  for (let at = path; ;) {
    const file = saver.follow(at);
    /** Undefined when it was not read: its changes still to be saved stand for it. */
    const text = saver.unsaved(at) === undefined ? await read(at).catch(() => null) : undefined;
    const done = await saver.exclusive(async () => {
      at = file.path;
      if (!todos.get(at)) {
        const unsaved = saver.unsaved(at);
        if (unsaved !== undefined) todos.loaded(at, unsaved);
        else if (text === undefined || file.changed()) return 'again';
        else if (text === null) return undefined;
        else {
          todos.loaded(at, text);
          saver.opened(at, fileOf(text));
        }
      }
      return changed(at);
    });
    file.end();
    if (done === 'again') continue;
    // One that fails is kept by the saver, says so, and is tried again with the next save.
    if (done) await saver.save();
    // It may have been renamed since, or opened.
    const now = done ? todos.pathOf(done.opening) : at;
    if (now !== undefined && !isOpen(now)) todos.closed(now);
    return done?.todo;
  }
}

/**
 * Completes the Open task of the Todo at `path` that a row of the Right sidebar shows, at `now`: the
 * same change its Task list makes. Says whether it is completed: not when its Todo cannot be changed
 * or the Task is gone. A row not yet redrawn after its Task was completed, a repeating one moved on
 * from the `due` it shows, is done already.
 */
export async function completeFrom(
  files: Files & { isOpen: (path: string) => boolean },
  path: string,
  { id, due }: { id: string; due: string },
  now: Date,
): Promise<boolean> {
  let done = false;
  await changeTodo(files, path, (todo) => {
    const task = taskIn(todo, id);
    done = task !== undefined;
    const already =
      task?.due !== due &&
      completedTasks(todo).some((copy) => copy.due === due && copy.title === task?.title);
    return already ? todo : completeTask(todo, id, now, taskId(todo));
  });
  return done;
}
