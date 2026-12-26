import { expect, test } from 'vitest';
import { addTask, readTodo, schedule, writeTodo, type Scheduled, type Task } from '../shared/todo';
import { autosave } from './autosave';
import { scheduledTasks } from './scheduledTasks';
import { fileOf, openTodos } from './todos';

const now = new Date(2026, 11, 25, 10, 12);
const PATH = 'Errands.todo';
const task = (id: string, due: string): Task => ({
  id,
  title: id,
  due,
  created: '2026-12-01T09:00',
});
const fileWith = (...tasks: Task[]) => writeTodo({ tags: [], bookmark: false, tasks });

/** The list of a window, its index answering from `index` when told to. */
function shown(index: Record<string, Scheduled[]>) {
  const answers: (() => void)[] = [];
  let fails = false;
  let complete = true;
  const todos = openTodos((path, text) => saver.edited(path, fileOf(text)));
  const saver = autosave(
    async () => {
      if (fails) throw new Error('disk full');
      return true;
    },
    () => {},
    () => {},
  );
  const read = () => {
    const now = { tasks: structuredClone(index), complete };
    return new Promise<typeof now>((go) => answers.push(() => go(now)));
  };
  const list = scheduledTasks({ todos, saver, read });
  let told = 0;
  list.subscribe(() => told++);
  return {
    todos,
    saver,
    list,
    /** Main answers every question so far, the latest first when `backwards`. */
    async answer(backwards = false) {
      const all = answers.splice(0);
      if (backwards) all.reverse();
      for (const go of all) {
        go();
        await new Promise((r) => setTimeout(r));
      }
    },
    told: () => told,
    fail: () => (fails = true),
    /** Main has read every Todo, or not yet. */
    completes: (all: boolean) => (complete = all),
    ids: () =>
      list.get() &&
      Object.fromEntries(
        Object.entries(list.get()!.tasks).map(([p, all]) => [p, all.map((t) => t.id)]),
      ),
  };
}
const due = (id: string) => ({ id, title: id, due: '2026-12-28' });

test('it is unknown until main answers, then as the index has it', async () => {
  const w = shown({ [PATH]: [due('a')] });
  w.list.load();
  expect(w.list.get()).toBeNull();
  await w.answer();
  expect(w.ids()).toEqual({ [PATH]: ['a'] });
});

test('an answer that changes nothing, or that a later one overtook, shows nothing new', async () => {
  const index = { [PATH]: [due('a')] };
  const w = shown(index);
  w.list.load();
  await w.answer();
  const before = w.list.get();
  w.list.load();
  await w.answer();
  expect(w.list.get()).toBe(before);
  expect(w.told()).toBe(1);

  w.list.load();
  index[PATH] = [due('b')];
  w.list.load();
  await w.answer(true);
  expect(w.ids()).toEqual({ [PATH]: ['b'] });
});

test('an Open todo is listed as it shows, before it is saved', async () => {
  const w = shown({ [PATH]: [due('a')], 'Other.todo': [due('o')] });
  w.list.load();
  await w.answer();
  w.todos.loaded(PATH, fileWith(task('a', '2026-12-28')));
  w.todos.change(PATH, (todo) => addTask(todo, 'b', now, 'b'));
  expect(w.ids()).toEqual({ [PATH]: ['a'], 'Other.todo': ['o'] }); // no Due date yet
  w.todos.change(PATH, (todo) => schedule(todo, 'b', { due: '2026-12-26' }));
  expect(w.ids()).toEqual({ [PATH]: ['b', 'a'], 'Other.todo': ['o'] });
  // The index, behind the window, does not take it back.
  w.list.load();
  await w.answer();
  expect(w.ids()).toEqual({ [PATH]: ['b', 'a'], 'Other.todo': ['o'] });
  // Nor does closing it, until main has what was saved.
  w.todos.closed(PATH);
  expect(w.ids()).toEqual({ [PATH]: ['b', 'a'], 'Other.todo': ['o'] });
});

test('a Todo closed with its save failed is listed with its changes', async () => {
  const w = shown({ [PATH]: [due('a')] });
  w.fail();
  w.list.load();
  await w.answer();
  w.todos.loaded(PATH, fileWith(task('a', '2026-12-28')));
  w.todos.change(PATH, (todo) => ({ ...todo, tasks: [task('z', '2026-12-29')] }));
  await w.saver.save();
  w.todos.closed(PATH);
  await w.answer();
  expect(w.ids()).toEqual({ [PATH]: ['z'] });
});

test('a renamed Open todo is listed once, at its new place', async () => {
  const w = shown({ [PATH]: [due('a')] });
  w.list.load();
  await w.answer();
  w.todos.loaded(PATH, fileWith(task('a', '2026-12-28')));
  w.todos.moved(PATH, 'House.todo');
  expect(w.ids()).toEqual({ 'House.todo': ['a'] }); // before main says so
});

test('an Open todo that failed its check has its Tasks marked', async () => {
  const w = shown({});
  w.list.load();
  await w.answer();
  const later = fileWith(task('a', '2026-12-28')).replace('"version": 1', '"version": 2');
  expect(readTodo(later).fault).toBe('locked');
  w.todos.loaded(PATH, later);
  expect(w.list.get()!.tasks).toEqual({ [PATH]: [{ ...due('a'), locked: true }] });
});

test('it says once main has read every Todo, though nothing more is listed then', async () => {
  const w = shown({});
  w.completes(false);
  w.list.load();
  await w.answer();
  expect(w.list.get()).toEqual({ tasks: {}, complete: false });
  w.completes(true);
  w.list.load();
  await w.answer();
  expect(w.list.get()).toEqual({ tasks: {}, complete: true });
  expect(w.told()).toBe(2);
});
