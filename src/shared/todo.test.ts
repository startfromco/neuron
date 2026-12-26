import { expect, test } from 'vitest';
import {
  addAttachments,
  addSubtask,
  addTask,
  BLANK_TODO,
  completedTasks,
  completeTask,
  deleteSubtask,
  deleteTask,
  moveSubtask,
  moveTask,
  openTasks,
  readTodo,
  removeAttachment,
  reopenTask,
  retitleSubtask,
  retitleTask,
  scheduledIn,
  schedule,
  searchTextOf,
  setBookmark,
  setDetails,
  setTags,
  tickSubtask,
  writeTodo,
  type Todo,
} from './todo';

/** Friday 25 December 2026, 10:12. */
const now = new Date(2026, 11, 25, 10, 12);

/** The file as the spec's example gives it, with one Open task above the Completed one. */
const FILE = `{
  "type": "neuron-todo",
  "version": 1,
  "tags": ["home"],
  "bookmark": true,
  "tasks": [
    {
      "id": "a1",
      "title": "Book the van",
      "created": "2026-12-25T10:12"
    },
    {
      "id": "k3f9x2",
      "title": "Renew passport",
      "details": "Photos are in the drawer",
      "due": "2026-12-28T09:00",
      "repeat": { "every": 2, "unit": "week", "days": ["mon", "thu"] },
      "created": "2026-12-25T10:12"
    },
    {
      "id": "z9",
      "title": "Give notice on the flat",
      "created": "2026-12-20T08:00",
      "completed": "2026-12-22T18:40"
    }
  ]
}
`;

const todoOf = (text: string): Todo => {
  const read = readTodo(text);
  if (read.fault) throw new Error(`not read: ${read.fault}`);
  return read.todo;
};
const titles = (tasks: readonly { title: string }[]) => tasks.map((t) => t.title);
/** A Todo with these Open tasks, the first at the top. */
const listOf = (...names: string[]) =>
  names.reduceRight((todo, title) => addTask(todo, title, now, title), todoOf(BLANK_TODO));
const failing = (change: (json: Record<string, unknown>) => void) => {
  const json = JSON.parse(FILE) as Record<string, unknown>;
  change(json);
  return readTodo(JSON.stringify(json));
};
const tasksOf = (json: Record<string, unknown>) => json.tasks as Record<string, unknown>[];

test('a Todo file reads as its Tags, its Bookmark and its Tasks', () => {
  const todo = todoOf(FILE);
  expect(todo.tags).toEqual(['home']);
  expect(todo.bookmark).toBe(true);
  expect(titles(openTasks(todo))).toEqual(['Book the van', 'Renew passport']);
  expect(titles(completedTasks(todo))).toEqual(['Give notice on the flat']);
  expect(openTasks(todo)[1]).toEqual({
    id: 'k3f9x2',
    title: 'Renew passport',
    details: 'Photos are in the drawer',
    due: '2026-12-28T09:00',
    repeat: { every: 2, unit: 'week', days: ['mon', 'thu'] },
    created: '2026-12-25T10:12',
  });
});

test('a Todo is written with two-space indent, leaving out what is empty', () => {
  expect(writeTodo(todoOf(BLANK_TODO))).toBe(
    '{\n  "type": "neuron-todo",\n  "version": 1,\n  "tasks": []\n}\n',
  );
  expect(BLANK_TODO).toBe('{\n  "type": "neuron-todo",\n  "version": 1,\n  "tasks": []\n}\n');
});

test('what is written reads back the same', () => {
  const todo = todoOf(FILE);
  expect(todoOf(writeTodo(todo))).toEqual(todo);
  expect(JSON.parse(writeTodo(todo))).toEqual(JSON.parse(FILE));
});

test('a trashed Todo keeps its date through a read and a write', () => {
  const trashed = failing((json) => (json.trashed = '2026-12-25T10:12:00+01:00'));
  expect(trashed.fault).toBeUndefined();
  expect(JSON.parse(writeTodo(trashed.todo!)).trashed).toBe('2026-12-25T10:12:00+01:00');
});

test('a trashed entry that is no date locks the file', () => {
  expect(failing((json) => (json.trashed = 'banana')).fault).toBe('locked');
});

test('text that is not a JSON object cannot be read', () => {
  expect(readTodo('').fault).toBe('unreadable');
  expect(readTodo('- [ ] a checklist').fault).toBe('unreadable');
  expect(readTodo('[]').fault).toBe('unreadable');
});

test('a byte order mark another app put before it does not hide a Todo', () => {
  const { todo, fault } = readTodo(`\uFEFF${FILE}`);
  expect(fault).toBeUndefined();
  expect(todo).toEqual(readTodo(FILE).todo);
});

test('a file from a later version is locked, and still shows its Tasks', () => {
  const later = failing((json) => (json.version = 2));
  expect(later.fault).toBe('locked');
  expect(titles(openTasks(later.todo!))).toEqual(['Book the van', 'Renew passport']);
});

test('an entry the format does not name locks the file', () => {
  expect(failing((json) => (json.colour = 'red')).fault).toBe('locked');
  expect(failing((json) => (tasksOf(json)[0]!.priority = 1)).fault).toBe('locked');
  expect(failing((json) => (json.type = 'todo')).fault).toBe('locked');
  expect(failing((json) => delete json.tasks).fault).toBe('locked');
});

test('a Task of the wrong shape locks the file', () => {
  expect(failing((json) => (tasksOf(json)[0]!.title = '')).fault).toBe('locked');
  expect(failing((json) => (tasksOf(json)[0]!.title = 'two\nlines')).fault).toBe('locked');
  expect(failing((json) => (tasksOf(json)[0]!.id = 'z9')).fault).toBe('locked'); // not unique
  expect(failing((json) => delete tasksOf(json)[0]!.created).fault).toBe('locked');
  expect(failing((json) => (tasksOf(json)[0]!.due = 'tomorrow')).fault).toBe('locked');
  expect(failing((json) => (tasksOf(json)[1]!.due = '2026-02-30')).fault).toBe('locked');
  expect(failing((json) => (tasksOf(json)[2]!.completed = true)).fault).toBe('locked');
});

test('a Repeat of the wrong shape locks the file', () => {
  const repeat = (value: unknown) => failing((json) => (tasksOf(json)[1]!.repeat = value)).fault;
  expect(repeat({ every: 1, unit: 'week' })).toBeUndefined();
  expect(repeat({ every: 1, unit: 'month', day: 31 })).toBeUndefined();
  expect(repeat({ every: 0, unit: 'week' })).toBe('locked');
  expect(repeat({ every: 1.5, unit: 'week' })).toBe('locked');
  expect(repeat({ every: 999, unit: 'year' })).toBeUndefined();
  expect(repeat({ every: 1000, unit: 'day' })).toBe('locked');
  expect(repeat({ every: 1, unit: 'fortnight' })).toBe('locked');
  expect(repeat({ every: 1, unit: 'week', days: [] })).toBe('locked');
  expect(repeat({ every: 1, unit: 'week', days: ['monday'] })).toBe('locked');
  expect(repeat({ every: 1, unit: 'day', days: ['mon'] })).toBe('locked');
  expect(repeat({ every: 1, unit: 'week', day: 3 })).toBe('locked');
  expect(repeat({ every: 1, unit: 'month', day: 32 })).toBe('locked');
  // A Repeat needs a Due date.
  expect(failing((json) => (tasksOf(json)[0]!.repeat = { every: 1, unit: 'day' })).fault).toBe(
    'locked',
  );
});

test('Open tasks read first whatever order the file lists them in, Completed latest first', () => {
  const todo = todoOf(
    JSON.stringify({
      type: 'neuron-todo',
      version: 1,
      tasks: [
        {
          id: '1',
          title: 'Done first',
          created: '2026-12-01T08:00',
          completed: '2026-12-02T08:00',
        },
        { id: '2', title: 'Open', created: '2026-12-01T08:00' },
        { id: '3', title: 'Done last', created: '2026-12-01T08:00', completed: '2026-12-03T08:00' },
      ],
    }),
  );
  expect(titles(todo.tasks)).toEqual(['Open', 'Done last', 'Done first']);
});

test('a new Task goes to the top of the Open tasks', () => {
  const todo = addTask(todoOf(FILE), '  Cancel the broadband ', now, 'n1');
  expect(titles(openTasks(todo))).toEqual([
    'Cancel the broadband',
    'Book the van',
    'Renew passport',
  ]);
  expect(openTasks(todo)[0]).toEqual({
    id: 'n1',
    title: 'Cancel the broadband',
    created: '2026-12-25T10:12',
  });
});

test('nothing typed adds nothing, and a Task title is one line', () => {
  const todo = todoOf(FILE);
  expect(addTask(todo, '   ', now, 'n1')).toBe(todo);
  expect(openTasks(addTask(todo, 'one\ntwo', now, 'n1'))[0]!.title).toBe('one two');
});

test('a Task title is edited in place, and emptying it deletes the Task', () => {
  const todo = todoOf(FILE);
  expect(titles(openTasks(retitleTask(todo, 'a1', 'Book the big van')))).toEqual([
    'Book the big van',
    'Renew passport',
  ]);
  expect(titles(openTasks(retitleTask(todo, 'a1', ' ')))).toEqual(['Renew passport']);
});

test('Details are set, kept as typed, and removed when emptied', () => {
  const todo = setDetails(todoOf(FILE), 'a1', 'Ask for\nthe long one');
  expect(openTasks(todo)[0]!.details).toBe('Ask for\nthe long one');
  expect('details' in openTasks(setDetails(todo, 'a1', '  '))[0]!).toBe(false);
});

test('a deleted Task is gone, Open or Completed', () => {
  const todo = deleteTask(deleteTask(todoOf(FILE), 'a1'), 'z9');
  expect(titles(todo.tasks)).toEqual(['Renew passport']);
});

test('completing a Task moves it to the top of the Completed tasks', () => {
  const todo = completeTask(todoOf(FILE), 'a1', now, 'n1');
  expect(titles(openTasks(todo))).toEqual(['Renew passport']);
  expect(titles(completedTasks(todo))).toEqual(['Book the van', 'Give notice on the flat']);
  expect(completedTasks(todo)[0]!.completed).toBe('2026-12-25T10:12');
});

test('reopening a Task returns it to the top of the Open tasks', () => {
  const todo = reopenTask(todoOf(FILE), 'z9');
  expect(titles(openTasks(todo))).toEqual([
    'Give notice on the flat',
    'Book the van',
    'Renew passport',
  ]);
  expect(completedTasks(todo)).toEqual([]);
  expect('completed' in openTasks(todo)[0]!).toBe(false);
});

test('completing a repeating Task leaves a Completed copy and moves the Open task on', () => {
  const todo = completeTask(todoOf(FILE), 'k3f9x2', now, 'copy');
  // The Open task keeps its id, its place and its Repeat; Monday the 28th moves to Thursday the 31st.
  expect(openTasks(todo)[1]).toEqual({
    id: 'k3f9x2',
    title: 'Renew passport',
    details: 'Photos are in the drawer',
    due: '2026-12-31T09:00',
    repeat: { every: 2, unit: 'week', days: ['mon', 'thu'] },
    created: '2026-12-25T10:12',
  });
  expect(completedTasks(todo)[0]).toEqual({
    id: 'copy',
    title: 'Renew passport',
    details: 'Photos are in the drawer',
    due: '2026-12-28T09:00',
    created: '2026-12-25T10:12',
    completed: '2026-12-25T10:12',
  });
});

test('reopening the copy of a repeating Task gives a plain Task', () => {
  const todo = reopenTask(completeTask(todoOf(FILE), 'k3f9x2', now, 'copy'), 'copy');
  expect(openTasks(todo)[0]).toEqual({
    id: 'copy',
    title: 'Renew passport',
    details: 'Photos are in the drawer',
    due: '2026-12-28T09:00',
    created: '2026-12-25T10:12',
  });
});

test('an Open task moves to a new place among the Open tasks', () => {
  const todo = listOf('a', 'b', 'c', 'd');
  expect(titles(openTasks(moveTask(todo, 'a', 2)))).toEqual(['b', 'c', 'a', 'd']);
  expect(titles(openTasks(moveTask(todo, 'd', 0)))).toEqual(['d', 'a', 'b', 'c']);
  // Past either end it stops there.
  expect(titles(openTasks(moveTask(todo, 'b', 9)))).toEqual(['a', 'c', 'd', 'b']);
  expect(titles(openTasks(moveTask(todo, 'b', -1)))).toEqual(['b', 'a', 'c', 'd']);
});

test('a Completed task cannot be reordered, and a move to the same place changes nothing', () => {
  const todo = todoOf(FILE);
  expect(moveTask(todo, 'z9', 0)).toBe(todo);
  expect(moveTask(todo, 'a1', 0)).toBe(todo);
});

test('a Due date is set, changed and cleared', () => {
  const todo = schedule(todoOf(FILE), 'a1', { due: '2026-12-26' });
  expect(openTasks(todo)[0]!.due).toBe('2026-12-26');
  expect('due' in openTasks(schedule(todo, 'a1', {}))[0]!).toBe(false);
});

test('clearing the Due date clears the Repeat with it', () => {
  const task = openTasks(schedule(todoOf(FILE), 'k3f9x2', {}))[1]!;
  expect('due' in task || 'repeat' in task).toBe(false);
});

test('a monthly or yearly Repeat keeps the day of the month it aims at', () => {
  const monthly = schedule(todoOf(FILE), 'a1', {
    due: '2027-01-31',
    repeat: { every: 1, unit: 'month' },
  });
  expect(openTasks(monthly)[0]!.repeat).toEqual({ every: 1, unit: 'month', day: 31 });
  // Moved on to February, it still aims at the 31st.
  const moved = completeTask(monthly, 'a1', new Date(2027, 0, 31), 'copy');
  expect(openTasks(moved)[0]!.due).toBe('2027-02-28');
  expect(openTasks(moved)[0]!.repeat).toEqual({ every: 1, unit: 'month', day: 31 });
  // A new day chosen by hand is the day it aims at from then on.
  const chosen = schedule(moved, 'a1', { due: '2027-02-15', repeat: openTasks(moved)[0]!.repeat });
  expect(openTasks(chosen)[0]!.repeat).toEqual({ every: 1, unit: 'month', day: 15 });
});

test('a time or a Repeat changed on the same day leaves the day a Repeat aims at', () => {
  const monthly = schedule(todoOf(FILE), 'a1', {
    due: '2027-01-31',
    repeat: { every: 1, unit: 'month' },
  });
  const moved = completeTask(monthly, 'a1', new Date(2027, 0, 31), 'copy');
  const { repeat } = openTasks(moved)[0]!;
  const timed = schedule(moved, 'a1', { due: '2027-02-28T09:00', repeat });
  expect(openTasks(timed)[0]!.repeat).toEqual({ every: 1, unit: 'month', day: 31 });
  const slower = schedule(timed, 'a1', {
    due: '2027-02-28T09:00',
    repeat: { every: 2, unit: 'month' },
  });
  expect(openTasks(slower)[0]!.repeat).toEqual({ every: 2, unit: 'month', day: 31 });
  // A Repeat chosen afresh aims at the day it is chosen on.
  const weekly = schedule(slower, 'a1', { due: '2027-02-28', repeat: { every: 1, unit: 'week' } });
  const again = schedule(weekly, 'a1', { due: '2027-02-28', repeat: { every: 1, unit: 'month' } });
  expect(openTasks(again)[0]!.repeat).toEqual({ every: 1, unit: 'month', day: 28 });
});

test('a Repeat is kept to a count a calendar can hold', () => {
  const every = (count: number) =>
    openTasks(
      schedule(todoOf(FILE), 'a1', { due: '2027-01-31', repeat: { every: count, unit: 'day' } }),
    )[0]!.repeat!.every;
  expect(every(Infinity)).toBe(1);
  expect(every(Number.NaN)).toBe(1);
  expect(every(5000)).toBe(999);
  expect(every(2.7)).toBe(2);
});

test('a weekly or daily Repeat keeps no day of the month, and weekdays go with weeks only', () => {
  const weekly = schedule(todoOf(FILE), 'a1', {
    due: '2026-12-28',
    repeat: { every: 1, unit: 'week', days: ['thu', 'mon'], day: 28 },
  });
  expect(openTasks(weekly)[0]!.repeat).toEqual({ every: 1, unit: 'week', days: ['mon', 'thu'] });
  const daily = schedule(todoOf(FILE), 'a1', {
    due: '2026-12-28',
    repeat: { every: 3, unit: 'day', days: ['mon'] },
  });
  expect(openTasks(daily)[0]!.repeat).toEqual({ every: 3, unit: 'day' });
});

test('Tags are kept once each, and the Bookmark is set and removed', () => {
  const todo = setBookmark(setTags(todoOf(FILE), ['home', 'move', 'home']), false);
  expect(todo.tags).toEqual(['home', 'move']);
  expect(JSON.parse(writeTodo(todo)).bookmark).toBeUndefined();
});

test('the Scheduled tasks are the Open tasks with a Due date', () => {
  const todo = schedule(
    completeTask(schedule(todoOf(FILE), 'a1', { due: '2026-12-26' }), 'a1', now, 'n'),
    'z9',
    {},
  );
  expect(scheduledIn({ todo })).toEqual([
    {
      id: 'k3f9x2',
      title: 'Renew passport',
      due: '2026-12-28T09:00',
      repeat: { every: 2, unit: 'week', days: ['mon', 'thu'] },
    },
  ]);
});

test('Search reads every Task title and Details, Open and Completed', () => {
  expect(searchTextOf(todoOf(FILE))).toBe(
    'Book the van\nRenew passport\nPhotos are in the drawer\nGive notice on the flat',
  );
});

/** FILE with two Subtasks, the first done, and an Attachment on "Book the van". */
const FULL = JSON.stringify({
  ...JSON.parse(FILE),
  tasks: tasksOf(JSON.parse(FILE)).map((task) =>
    task.id === 'a1'
      ? {
          id: 'a1',
          title: 'Book the van',
          subtasks: [
            { id: 's1', title: 'Compare prices', completed: '2026-12-25T09:00' },
            { id: 's2', title: 'Ask for a ramp' },
          ],
          attachments: ['quote.pdf'],
          created: '2026-12-25T10:12',
        }
      : task,
  ),
});
const van = (todo: Todo) => todo.tasks.find((task) => task.id === 'a1')!;
const steps = (todo: Todo) =>
  (van(todo).subtasks ?? []).map((s) => (s.completed ? `${s.title} ✓` : s.title));

test('a Task reads with its Subtasks and Attachments, and is written back the same', () => {
  const todo = todoOf(FULL);
  expect(steps(todo)).toEqual(['Compare prices ✓', 'Ask for a ramp']);
  expect(van(todo).attachments).toEqual(['quote.pdf']);
  expect(JSON.stringify(JSON.parse(writeTodo(todo)))).toBe(FULL);
});

test('Subtasks or Attachments of the wrong shape lock the file, and what can be shown still is', () => {
  const locks = (change: (task: Record<string, unknown>) => void) => {
    const json = JSON.parse(FULL) as Record<string, unknown>;
    change(tasksOf(json)[0]!);
    return readTodo(JSON.stringify(json));
  };
  const bad: ((task: Record<string, unknown>) => void)[] = [
    (task) => (task.subtasks = 'none'),
    (task) => (task.subtasks = [{ id: 's1', title: ' ' }]),
    (task) => (task.subtasks = [{ id: 's1', title: 'two\nlines' }]),
    (task) => (task.subtasks = [{ title: 'no id' }]),
    (task) => (task.subtasks = [{ id: 's1', title: 'A', completed: true }]),
    (task) => (task.subtasks = [{ id: 's1', title: 'A', due: '2026-12-25' }]),
    (task) =>
      (task.subtasks = [
        { id: 's1', title: 'A' },
        { id: 's1', title: 'B' },
      ]),
    (task) => (task.attachments = 'quote.pdf'),
    (task) => (task.attachments = ['']),
    (task) => (task.attachments = ['Files/quote.pdf']),
    (task) => (task.attachments = ['quote.pdf', 'quote.pdf']),
    (task) => (task.attachments = ['Plan.md']),
    (task) => (task.attachments = ['Plan.todo']),
  ];
  for (const change of bad) expect(locks(change).fault).toBe('locked');

  const shown = locks((task) => {
    task.subtasks = [{ id: 's1', title: 'A', due: 1 }, { id: 's1', title: 'B' }, { title: '' }, 3];
    task.attachments = ['quote.pdf', 'a/b.png', 7, 'quote.pdf'];
  }).todo!;
  expect(steps(shown)).toEqual(['A', 'B']);
  expect(new Set(van(shown).subtasks!.map((s) => s.id)).size).toBe(2);
  expect(van(shown).attachments).toEqual(['quote.pdf']);
});

test('the same Subtask id may be used in two Tasks', () => {
  const json = JSON.parse(FULL) as Record<string, unknown>;
  tasksOf(json)[1]!.subtasks = [{ id: 's1', title: 'Take photos' }];
  expect(readTodo(JSON.stringify(json)).fault).toBeUndefined();
});

test('a Subtask is added at the end, or after the one named', () => {
  const todo = addSubtask(todoOf(FULL), 'a1', ' Book it ', 's3');
  expect(steps(todo)).toEqual(['Compare prices ✓', 'Ask for a ramp', 'Book it']);
  expect(steps(addSubtask(todo, 'a1', 'Check the size', 's4', 's1'))).toEqual([
    'Compare prices ✓',
    'Check the size',
    'Ask for a ramp',
    'Book it',
  ]);
  // One named that has gone since is no place: it goes to the end.
  expect(steps(addSubtask(todo, 'a1', 'Last', 's4', 'gone')).at(-1)).toBe('Last');
  expect(addSubtask(todo, 'a1', '  ', 's5')).toBe(todo);
  expect(addSubtask(todo, 'gone', 'Lost', 's5')).toBe(todo);
});

test('a Subtask is edited in place, and emptying it deletes it', () => {
  const todo = retitleSubtask(todoOf(FULL), 'a1', 's2', 'Ask for\na long ramp');
  expect(steps(todo)).toEqual(['Compare prices ✓', 'Ask for a long ramp']);
  const none = deleteSubtask(retitleSubtask(todo, 'a1', 's2', ''), 'a1', 's1');
  expect('subtasks' in van(none)).toBe(false);
  expect(deleteSubtask(none, 'a1', 's1')).toBe(none);
});

test('a Subtask is ticked and unticked where it is', () => {
  const todo = tickSubtask(todoOf(FULL), 'a1', 's2', now);
  expect(steps(todo)).toEqual(['Compare prices ✓', 'Ask for a ramp ✓']);
  expect(van(todo).subtasks![1]!.completed).toBe('2026-12-25T10:12');
  expect(steps(tickSubtask(todo, 'a1', 's1', now))).toEqual(['Compare prices', 'Ask for a ramp ✓']);
});

test('a Subtask moves among the Subtasks of its Task', () => {
  const todo = addSubtask(todoOf(FULL), 'a1', 'Book it', 's3');
  expect(steps(moveSubtask(todo, 'a1', 's3', 0))).toEqual([
    'Book it',
    'Compare prices ✓',
    'Ask for a ramp',
  ]);
  expect(steps(moveSubtask(todo, 'a1', 's1', 9)).at(-1)).toBe('Compare prices ✓');
  expect(moveSubtask(todo, 'a1', 's1', -1)).toBe(todo);
  expect(moveSubtask(todo, 'a1', 'gone', 0)).toBe(todo);
});

test('completing a Task leaves its Subtasks as they are', () => {
  expect(steps(completeTask(todoOf(FULL), 'a1', now, 'n'))).toEqual([
    'Compare prices ✓',
    'Ask for a ramp',
  ]);
});

test('completing a repeating Task unticks the Subtasks of the one that comes back', () => {
  const daily = schedule(todoOf(FULL), 'a1', {
    due: '2026-12-25',
    repeat: { every: 1, unit: 'day' },
  });
  const todo = completeTask(daily, 'a1', now, 'copy');
  expect(steps(todo)).toEqual(['Compare prices', 'Ask for a ramp']);
  expect(van(todo).attachments).toEqual(['quote.pdf']);
  const copy = completedTasks(todo)[0]!;
  expect(copy.subtasks!.map((s) => !!s.completed)).toEqual([true, false]);
  expect(copy.attachments).toEqual(['quote.pdf']);
});

test('Attachments are added once each, by name, and taken off', () => {
  const todo = addAttachments(todoOf(FULL), 'a1', ['van.png', 'QUOTE.pdf', 'van.png']);
  expect(van(todo).attachments).toEqual(['quote.pdf', 'van.png']);
  // Nothing new is no change, so there is nothing to undo.
  expect(addAttachments(todo, 'a1', ['van.png'])).toBe(todo);
  expect(addAttachments(todo, 'a1', [])).toBe(todo);
  const none = removeAttachment(removeAttachment(todo, 'a1', 'van.png'), 'a1', 'quote.pdf');
  expect('attachments' in van(none)).toBe(false);
  expect(removeAttachment(none, 'a1', 'quote.pdf')).toBe(none);
});

test("Search reads a Task's Subtasks and the names of its Attachments", () => {
  expect(searchTextOf(todoOf(FULL)).split('\n').slice(0, 5)).toEqual([
    'Book the van',
    'Compare prices',
    'Ask for a ramp',
    'quote.pdf',
    'Renew passport',
  ]);
});

test('a change to a Subtask that has gone changes nothing', () => {
  const todo = todoOf(FULL);
  expect(retitleSubtask(todo, 'a1', 'gone', 'x')).toBe(todo);
  expect(tickSubtask(todo, 'a1', 'gone', now)).toBe(todo);
  expect(deleteSubtask(todo, 'gone', 's1')).toBe(todo);
});
