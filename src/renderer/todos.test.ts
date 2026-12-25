import { expect, test } from 'vitest';
import { addTask, BLANK_TODO, openTasks, readTodo, writeTodo } from '../shared/todo';
import { openTodos, taskId } from './todos';

const now = new Date(2026, 11, 25, 10, 12);
const titles = (todos: ReturnType<typeof openTodos>, path: string) =>
  openTasks(todos.get(path)!.todo).map((task) => task.title);
/** A set of Open todos with one loaded at `Moving.todo`, and every edit it reports. */
function opened() {
  const edits: [string, string][] = [];
  const todos = openTodos((path, text) => edits.push([path, text]));
  todos.loaded('Moving.todo', BLANK_TODO);
  return { todos, edits };
}
const add = (todos: ReturnType<typeof openTodos>, title: string) =>
  todos.change('Moving.todo', (todo) => addTask(todo, title, now, title));

test('a change shows at once and is reported as the file to write', () => {
  const { todos, edits } = opened();
  let told = 0;
  todos.subscribe('Moving.todo', () => told++);

  expect(add(todos, 'Book the van')).toBe(true);
  expect(titles(todos, 'Moving.todo')).toEqual(['Book the van']);
  expect(told).toBe(1);
  expect(edits).toEqual([['Moving.todo', writeTodo(todos.get('Moving.todo')!.todo)]]);
});

test('a change that changes nothing is not reported and leaves nothing to undo', () => {
  const { todos, edits } = opened();
  expect(add(todos, '   ')).toBe(false);
  expect(edits).toEqual([]);
  expect(todos.undo('Moving.todo')).toBe(false);
});

test('undo takes back each change in turn, and redo puts it back', () => {
  const { todos, edits } = opened();
  add(todos, 'Book the van');
  add(todos, 'Renew passport');

  expect(todos.undo('Moving.todo')).toBe(true);
  expect(titles(todos, 'Moving.todo')).toEqual(['Book the van']);
  expect(todos.undo('Moving.todo')).toBe(true);
  expect(titles(todos, 'Moving.todo')).toEqual([]);
  expect(todos.undo('Moving.todo')).toBe(false);
  expect(todos.redo('Moving.todo')).toBe(true);
  expect(todos.redo('Moving.todo')).toBe(true);
  expect(titles(todos, 'Moving.todo')).toEqual(['Renew passport', 'Book the van']);
  expect(todos.redo('Moving.todo')).toBe(false);
  // Each step is a change to save.
  expect(edits).toHaveLength(6);
});

test('a new change after an undo forgets what was undone', () => {
  const { todos } = opened();
  add(todos, 'Book the van');
  todos.undo('Moving.todo');
  add(todos, 'Renew passport');
  expect(todos.redo('Moving.todo')).toBe(false);
  expect(titles(todos, 'Moving.todo')).toEqual(['Renew passport']);
});

test('a file that failed its check shows what it holds and takes no change', () => {
  const { todos, edits } = opened();
  todos.loaded('Later.todo', '{"type":"neuron-todo","version":2,"tasks":[]}');
  expect(todos.get('Later.todo')!.fault).toBe('locked');
  expect(todos.change('Later.todo', (todo) => addTask(todo, 'Book the van', now, 'a'))).toBe(false);
  todos.loaded('Broken.todo', 'not json');
  expect(todos.get('Broken.todo')).toMatchObject({ fault: 'unreadable' });
  expect(edits).toEqual([]);
});

test('a file read again replaces what shows and starts undo afresh, without being reported', () => {
  const { todos, edits } = opened();
  add(todos, 'Book the van');
  const disk = writeTodo(addTask(readTodo(BLANK_TODO).todo!, 'Theirs', now, 't'));
  todos.loaded('Moving.todo', disk);
  expect(titles(todos, 'Moving.todo')).toEqual(['Theirs']);
  expect(todos.undo('Moving.todo')).toBe(false);
  expect(edits).toHaveLength(1);
});

test('an Open todo follows its file when it or its Folder is renamed or moved, and is let go when closed', () => {
  const { todos } = opened();
  add(todos, 'Book the van');
  todos.loaded('Work/Errands.todo', BLANK_TODO);
  let told = 0;
  todos.subscribe('House.todo', () => told++);

  todos.moved('Moving.todo', 'House.todo');
  todos.moved('Work', 'Home');
  expect(todos.get('Moving.todo')).toBeUndefined();
  expect(titles(todos, 'House.todo')).toEqual(['Book the van']);
  expect(todos.get('Home/Errands.todo')).toBeDefined();
  expect(todos.undo('House.todo')).toBe(true); // its undo came with it
  expect(told).toBeGreaterThan(0);

  todos.closed('House.todo');
  expect(todos.get('House.todo')).toBeUndefined();
  expect(todos.paths()).toEqual(['Home/Errands.todo']);
});

test('a new Task gets an id no Task of its Todo has', () => {
  const todo = addTask(readTodo(BLANK_TODO).todo!, 'Book the van', now, 'i00000');
  // 0.5 is "i" in base 36: the first try is taken, the next is not.
  const tries = [0.5, 0.75];
  expect(taskId(todo, () => tries.shift()!)).toBe('r00000');
});
