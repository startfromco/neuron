import { beforeEach, expect, test } from 'vitest';
import { addTask, readTodo, setBookmark, taskIn, writeTodo, type Task } from '../shared/todo';
import { autosave } from './autosave';
import { changeTodo, completeFrom, loadTodo } from './todoFiles';
import { fileOf, openTodos } from './todos';

const now = new Date(2026, 11, 25, 10, 12);
const PATH = 'Errands.todo';
const created = '2026-12-01T09:00';
const twine: Task = { id: 'a', title: 'Twine', due: '2026-12-25T16:00', created };
const books: Task = { id: 'b', title: 'Books', due: '2026-12-28', created };
const fileWith = (...tasks: Task[]) => writeTodo({ tags: ['home'], bookmark: true, tasks });

let disk: Map<string, string>;
let failing: boolean;
/** Runs as main reads a file, after it took the text: what happens meanwhile. */
let whileReading: (() => unknown) | undefined;
/** Runs as main writes a file, before it looks at what is there. */
let whileWriting: (() => unknown) | undefined;
let refused: string[];
let open: Set<string>;
let todos: ReturnType<typeof openTodos>;
let saver: ReturnType<typeof autosave>;

beforeEach(() => {
  disk = new Map([[PATH, fileWith(twine, books)]]);
  failing = false;
  whileReading = whileWriting = undefined;
  refused = [];
  open = new Set();
  todos = openTodos((path, text) => saver.edited(path, fileOf(text)));
  // As main writes a Todo: refused when the file is not what was last read or written.
  saver = autosave(
    async (path, text, expected) => {
      const meanwhile = whileWriting;
      whileWriting = undefined;
      await meanwhile?.();
      if (failing) throw new Error('disk full');
      if (expected !== undefined && disk.has(path) && disk.get(path) !== expected) return false;
      disk.set(path, text);
      return true;
    },
    () => {},
    (path) => refused.push(path),
  );
});

const read = async (path: string) => {
  const text = disk.get(path);
  if (text === undefined) throw new Error('ENOENT');
  const meanwhile = whileReading;
  whileReading = undefined;
  await meanwhile?.();
  return text;
};
const files = () => ({ todos, saver, read });
/** Opens the Todo as its Task list does. */
async function show(path = PATH) {
  open.add(path);
  await loadTodo(files(), path);
}
/** Completes the Task `id` from its row in the Right sidebar, which says it is due as the file does unless `due` says otherwise. */
const complete = (id: string, path = PATH, due = id === 'a' ? twine.due! : books.due!) =>
  completeFrom({ ...files(), isOpen: (p) => open.has(p) }, path, { id, due }, now);
const onDisk = (path = PATH) => readTodo(disk.get(path)!).todo!;

test('a Task of a Todo not open is completed in its file, and the rest of the file is kept', async () => {
  expect(await complete('a')).toBe(true);
  expect(disk.get(PATH)).toBe(fileWith(books, { ...twine, completed: '2026-12-25T10:12' }));
  expect(todos.get(PATH)).toBeUndefined(); // not left open behind the person's back
});

test('a repeating Task moves on to its next Due date and leaves a Completed copy', async () => {
  disk.set(PATH, fileWith({ ...twine, repeat: { every: 1, unit: 'day' } }));
  await complete('a');
  const [task, copy] = onDisk().tasks;
  expect(task).toMatchObject({ id: 'a', due: '2026-12-26T16:00' });
  expect(copy).toMatchObject({
    title: 'Twine',
    due: '2026-12-25T16:00',
    completed: '2026-12-25T10:12',
  });
});

test('in an Open todo it joins the changes not yet saved, at once and to be undone', async () => {
  await show();
  todos.change(PATH, (todo) => addTask(todo, 'Unsaved', now, 'c'));
  const done = complete('a');
  expect(taskIn(todos.get(PATH)!.todo, 'a')!.completed).toBe('2026-12-25T10:12'); // before any await
  expect(await done).toBe(true);
  await saver.save();
  expect(onDisk().tasks.map((task) => task.title)).toEqual(['Unsaved', 'Books', 'Twine']);
  expect(todos.undo(PATH)).toBe(true);
  expect(taskIn(todos.get(PATH)!.todo, 'a')!.completed).toBeUndefined();
  expect(taskIn(todos.get(PATH)!.todo, 'c')).toBeDefined();
});

test('a Todo that failed its check, one gone and a Task gone are left alone, and say so', async () => {
  const later = '{"type":"neuron-todo","version":2,"tasks":[{"id":"a","title":"Twine"}]}';
  disk.set(PATH, later);
  expect(await complete('a')).toBe(false);
  expect(disk.get(PATH)).toBe(later);
  await show();
  expect(await complete('a')).toBe(false);
  expect(await complete('a', 'Gone.todo')).toBe(false);
  expect([...disk.keys()]).toEqual([PATH]);
  disk.set('Other.todo', fileWith(books));
  expect(await complete('a', 'Other.todo')).toBe(false);
  expect(disk.get('Other.todo')).toBe(fileWith(books));
});

test('a file changed outside before the write is never written over: the change goes to the conflict path', async () => {
  const theirs = fileWith(twine, { ...books, title: 'Books, theirs' });
  whileWriting = () => disk.set(PATH, theirs);
  await complete('a');
  expect(disk.get(PATH)).toBe(theirs);
  expect(refused).toEqual([PATH]);
  expect(taskIn(readTodo(saver.unsaved(PATH)!).todo!, 'a')!.completed).toBeDefined();
});

test.each(['reading', 'writing'])(
  'a Todo opened while its Task is being completed shows it completed: while %s',
  async (when) => {
    let shown: Promise<void> | undefined;
    const opens = () => void (shown = show());
    if (when === 'reading') whileReading = opens;
    else whileWriting = opens;
    await complete('a');
    await shown;
    expect(taskIn(todos.get(PATH)!.todo, 'a')!.completed).toBeDefined();
    // And the next change there keeps it.
    todos.change(PATH, (todo) => addTask(todo, 'More', now, 'm'));
    await saver.save();
    expect(refused).toEqual([]);
    expect(onDisk().tasks.map((task) => task.title)).toEqual(['More', 'Books', 'Twine']);
  },
);

test('a completion whose save failed is kept, shown when its Todo opens, and written by the next save', async () => {
  failing = true;
  await complete('a');
  expect(disk.get(PATH)).toBe(fileWith(twine, books));
  await show();
  expect(taskIn(todos.get(PATH)!.todo, 'a')!.completed).toBeDefined();
  failing = false;
  await saver.save();
  expect(taskIn(onDisk(), 'a')!.completed).toBeDefined();
});

test('a second Task completed after a save failed keeps the first', async () => {
  failing = true;
  await complete('a');
  failing = false;
  await complete('b');
  expect(onDisk().tasks.every((task) => task.completed)).toBe(true);
});

test('two Tasks of one Todo completed at once are both completed', async () => {
  await Promise.all([complete('a'), complete('b')]);
  expect(onDisk().tasks.every((task) => task.completed)).toBe(true);
  expect(refused).toEqual([]);
});

test('a rename asked for meanwhile waits, and takes the completed Task along', async () => {
  let renamed: Promise<void> | undefined;
  whileReading = () => {
    renamed = saver.exclusive(async () => {
      disk.set('House.todo', disk.get(PATH)!);
      disk.delete(PATH);
      saver.moved(PATH, 'House.todo');
      todos.moved(PATH, 'House.todo');
    });
  };
  await complete('a');
  await renamed;
  await saver.save();
  expect([...disk.keys()]).toEqual(['House.todo']);
  expect(taskIn(onDisk('House.todo'), 'a')!.completed).toBeDefined();
  expect(todos.paths()).toEqual([]);
});

test('a load no longer wanted holds nothing', async () => {
  await loadTodo(files(), PATH, () => false);
  expect(todos.get(PATH)).toBeUndefined();
});

test.each(['before', 'after'])(
  'an undo made while a save is running is kept when the Todo is closed and opened again: its file read %s the save writes it',
  async (when) => {
    await show();
    todos.change(PATH, (todo) => addTask(todo, 'Mistake', now, 'm'));
    let land = () => {};
    const landing = new Promise<void>((go) => (land = go));
    const before = disk.get(PATH)!;
    whileWriting = () => landing;
    const saving = saver.save();
    await Promise.resolve();
    todos.undo(PATH);
    if (when === 'after') disk.set(PATH, fileWith({ id: 'm', title: 'Mistake', created }, twine));
    todos.closed(PATH);
    await show();
    expect(todos.text(PATH)).toBe(before);
    disk.set(PATH, before);
    land();
    await saving;
    await saver.save();
    expect(disk.get(PATH)).toBe(before);
    expect(refused).toEqual([]);
  },
);

test('a read that never ends holds up no save of another Todo', async () => {
  disk.set('Other.todo', fileWith(books));
  whileReading = () => new Promise(() => {});
  void complete('a');
  await show('Other.todo');
  todos.change('Other.todo', (todo) => addTask(todo, 'More', now, 'm'));
  const saved = await Promise.race([
    saver.save(),
    new Promise((late) => setTimeout(() => late('held up'), 50)),
  ]);
  expect(saved).toBe(true);
  expect(onDisk('Other.todo').tasks.map((task) => task.title)).toEqual(['More', 'Books']);
});

test('a Todo Neuron rewrote while it was read is read again, so nothing of the rewrite is lost', async () => {
  // As Bookmarking a Selection does: main writes the file, and the window hears of it once done.
  whileReading = () =>
    void saver.exclusive(async () => {
      disk.set(PATH, writeTodo({ ...onDisk(), bookmark: false }));
    });
  expect(await complete('a')).toBe(true);
  expect(refused).toEqual([]);
  expect(onDisk().bookmark).toBe(false);
  expect(taskIn(onDisk(), 'a')!.completed).toBeDefined();
});

test('a Todo renamed while it was read is completed at its new place, never written back at the old one', async () => {
  whileReading = async () => {
    await saver.exclusive(async () => {
      disk.set('House.todo', disk.get(PATH)!);
      disk.delete(PATH);
      saver.moved(PATH, 'House.todo');
    });
  };
  expect(await complete('a')).toBe(true);
  expect([...disk.keys()]).toEqual(['House.todo']);
  expect(taskIn(onDisk('House.todo'), 'a')!.completed).toBeDefined();
});

test.each([
  ['a Task', undefined],
  ['a repeating Task', { every: 1, unit: 'day' } as const],
])(
  'a second press on a row still showing %s just completed changes nothing more and says it is done',
  async (_, repeat) => {
    disk.set(PATH, fileWith({ ...twine, ...(repeat && { repeat }) }));
    expect(await Promise.all([complete('a'), complete('a')])).toEqual([true, true]);
    const once = disk.get(PATH);
    expect(onDisk().tasks.filter((task) => task.completed)).toHaveLength(1);
    expect(await complete('a')).toBe(true);
    expect(disk.get(PATH)).toBe(once);
  },
);

test('a repeating Task’s row, once it shows the next Due date, completes it again', async () => {
  disk.set(PATH, fileWith({ ...twine, repeat: { every: 1, unit: 'day' } }));
  await complete('a');
  expect(await complete('a', PATH, '2026-12-26T16:00')).toBe(true);
  expect(onDisk().tasks[0]!.due).toBe('2026-12-27T16:00');
});

test('a Task whose Due date was changed elsewhere is completed all the same', async () => {
  expect(await complete('a', PATH, '2026-12-20')).toBe(true);
  expect(taskIn(onDisk(), 'a')!.completed).toBeDefined();
});

test('any other change to a Todo not open takes in changes still to be saved', async () => {
  failing = true;
  await complete('a');
  failing = false;
  const isOpen = (path: string) => open.has(path);
  const after = await changeTodo({ ...files(), isOpen }, PATH, (todo) => setBookmark(todo, false));
  expect(after?.bookmark).toBe(false);
  expect(onDisk().bookmark).toBe(false);
  expect(taskIn(onDisk(), 'a')!.completed).toBeDefined();
  expect(todos.paths()).toEqual([]);
  expect(await changeTodo({ ...files(), isOpen }, 'Gone.todo', (todo) => todo)).toBeUndefined();
});
