import { expect, test } from 'vitest';
import { addSubtask, addTask, BLANK_TODO, openTasks, readTodo, writeTodo } from '../shared/todo';
import { openTodos, subtaskId, taskId } from './todos';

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

test('an opening of a Todo stays the same through changes, renames and a file read again, and no other has it', () => {
  const { todos } = opened();
  const { opening } = todos.get('Moving.todo')!;
  // A Conflicted copy: its Tasks have the same ids.
  todos.loaded('Copy.todo', BLANK_TODO);
  expect(todos.get('Copy.todo')!.opening).not.toBe(opening);

  add(todos, 'Book the van');
  todos.undo('Moving.todo');
  todos.redo('Moving.todo');
  todos.loaded('Moving.todo', BLANK_TODO);
  todos.moved('Moving.todo', 'House.todo');
  expect(todos.get('House.todo')!.opening).toBe(opening);
  expect(todos.pathOf(opening)).toBe('House.todo');

  todos.closed('House.todo');
  todos.loaded('House.todo', BLANK_TODO);
  expect(todos.get('House.todo')!.opening).not.toBe(opening);
  expect(todos.pathOf(opening)).toBeUndefined();
});

test('a new Subtask gets an id no Subtask of its Task has, though another Task may', () => {
  const { todos } = opened();
  const one = subtaskId(todos.get('Moving.todo')!.todo, 'a', () => 0.25);
  todos.change('Moving.todo', (todo) => addTask(addTask(todo, 'A', now, 'a'), 'B', now, 'b'));
  todos.change('Moving.todo', (todo) => addSubtask(todo, 'a', 'First', one));
  const { todo } = todos.get('Moving.todo')!;
  const turns = [0.25, 0.75];
  expect(subtaskId(todo, 'a', () => turns.shift()!)).not.toBe(one);
  expect(turns).toEqual([]);
  expect(subtaskId(todo, 'b', () => 0.25)).toBe(one);
});

test('a new Task gets an id no Task of its Todo has', () => {
  const todo = addTask(readTodo(BLANK_TODO).todo!, 'Book the van', now, 'i00000');
  // 0.5 is "i" in base 36: the first try is taken, the next is not.
  const tries = [0.5, 0.75];
  expect(taskId(todo, () => tries.shift()!)).toBe('r00000');
});

/** The Open todo's file with its Bookmark set, as main writes it for a batch. */
const bookmarked = (text: string, on = true) =>
  writeTodo({ ...readTodo(text).todo!, bookmark: on });

test('a Bookmark main wrote shows, and undo passes over it to the changes made before', () => {
  const { todos, edits } = opened();
  add(todos, 'Book the van');
  add(todos, 'Renew passport');
  todos.undo('Moving.todo');
  const was = todos.text('Moving.todo');
  edits.length = 0;
  todos.rewritten('Moving.todo', bookmarked(was), was);
  expect(todos.get('Moving.todo')!.todo.bookmark).toBe(true);
  expect(edits).toEqual([]); // main wrote it already

  expect(todos.redo('Moving.todo')).toBe(true);
  expect(titles(todos, 'Moving.todo')).toEqual(['Renew passport', 'Book the van']);
  expect(todos.undo('Moving.todo')).toBe(true);
  expect(todos.undo('Moving.todo')).toBe(true);
  expect(titles(todos, 'Moving.todo')).toEqual([]);
  expect(todos.get('Moving.todo')!.todo.bookmark).toBe(true);
});

test('a change made while main wrote a Bookmark stays, and is reported to be written', () => {
  const { todos, edits } = opened();
  const was = todos.text('Moving.todo');
  add(todos, 'Book the van');
  edits.length = 0;
  todos.rewritten('Moving.todo', bookmarked(was), was);
  expect(titles(todos, 'Moving.todo')).toEqual(['Book the van']);
  expect(todos.get('Moving.todo')!.todo.bookmark).toBe(true);
  expect(edits).toEqual([['Moving.todo', todos.text('Moving.todo')]]);
});

test('a file main wrote that had changed otherwise shows as it is, and undo starts afresh', () => {
  const { todos, edits } = opened();
  add(todos, 'Book the van');
  const was = todos.text('Moving.todo');
  const theirs = writeTodo(addTask(readTodo(was).todo!, 'Theirs', now, 't'));
  edits.length = 0;
  todos.rewritten('Moving.todo', bookmarked(theirs), was);
  expect(titles(todos, 'Moving.todo')).toEqual(['Theirs', 'Book the van']);
  expect(todos.undo('Moving.todo')).toBe(false);
  expect(edits).toEqual([]);
});

test('a Bookmark toggled before main wrote one leaves no undo that does nothing', () => {
  const { todos } = opened();
  add(todos, 'Book the van');
  todos.change('Moving.todo', (todo) => ({ ...todo, bookmark: true }));
  const was = todos.text('Moving.todo');
  todos.rewritten('Moving.todo', bookmarked(was, false), was);
  expect(todos.undo('Moving.todo')).toBe(true);
  expect(titles(todos, 'Moving.todo')).toEqual([]);
});

test('an existing Todo opens in Read mode, a New Todo can open in Edit mode, and the mode stays until closed', () => {
  const { todos, edits } = opened();
  expect(todos.get('Moving.todo')!.read).toBe(true);

  todos.loaded('Untitled.todo', BLANK_TODO, false);
  expect(todos.get('Untitled.todo')!.read).toBe(false);

  let told = 0;
  todos.subscribe('Moving.todo', () => told++);
  expect(todos.setRead('Moving.todo', false)).toBe(true);
  expect(todos.get('Moving.todo')!.read).toBe(false);
  expect(told).toBe(1);
  // Toggling mode writes no file and adds no undo step.
  expect(edits).toEqual([]);
  expect(todos.undo('Moving.todo')).toBe(false);
  expect(todos.setRead('Moving.todo', false)).toBe(false);

  // Mode survives edits, undo/redo, reloads, rewrites, and renames.
  add(todos, 'Book the van');
  todos.undo('Moving.todo');
  todos.redo('Moving.todo');
  const was = todos.text('Moving.todo');
  todos.rewritten('Moving.todo', bookmarked(was), was);
  todos.loaded('Moving.todo', was);
  todos.moved('Moving.todo', 'House.todo');
  expect(todos.get('House.todo')!.read).toBe(false);

  // Closing forgets the mode, so reopening starts in Read mode again.
  todos.closed('House.todo');
  todos.loaded('House.todo', BLANK_TODO);
  expect(todos.get('House.todo')!.read).toBe(true);

  // A Todo that failed its check or is not open cannot switch mode.
  todos.loaded('Later.todo', '{"type":"neuron-todo","version":2,"tasks":[]}');
  expect(todos.setRead('Later.todo', false)).toBe(false);
  expect(todos.setRead('Missing.todo', false)).toBe(false);
});
