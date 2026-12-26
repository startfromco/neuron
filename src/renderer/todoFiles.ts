/**
 * Between the Open todos and their files (spec section 27): the one way a Todo's file is read to be
 * changed, by its Task list and by the Right sidebar alike.
 */
import { completeTask } from '../shared/todo';
import type { autosave } from './autosave';
import { fileOf, taskId, type OpenTodos } from './todos';

type Files = {
  todos: OpenTodos;
  saver: ReturnType<typeof autosave>;
  /** The file at a path, as main reads it. */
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
 * Completes the Open task `id` of the Todo at `path` at `now`, for the Right sidebar: the same change
 * its Task list makes. In an Open todo it is one more change to it, made before this returns, and
 * autosaved. One not open is read, changed and saved with no rename or move of it in between, and let
 * go again unless `isOpen` by then. Says whether the Task was completed: not in a Todo that failed
 * its check or cannot be read, nor when the Task is gone or done.
 */
export async function completeFrom(
  { isOpen, ...files }: Files & { isOpen: (path: string) => boolean },
  path: string,
  id: string,
  now: Date,
): Promise<boolean> {
  const { todos, saver } = files;
  const complete = () => todos.change(path, (todo) => completeTask(todo, id, now, taskId(todo)));
  if (todos.get(path)) return complete();
  let opening: number | undefined;
  const done = await saver.exclusive(async () => {
    await loadTodo(files, path).catch(() => {});
    opening = todos.get(path)?.opening;
    return complete();
  });
  // One that fails is kept by the saver, says so, and is tried again with the next save.
  if (done) await saver.save();
  // It may have been renamed since, or opened.
  const at = opening === undefined ? undefined : todos.pathOf(opening);
  if (at !== undefined && !isOpen(at)) todos.closed(at);
  return done;
}
