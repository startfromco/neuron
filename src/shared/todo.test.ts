import { expect, test } from 'vitest';
import {
  addTask,
  BLANK_TODO,
  completedTasks,
  completeTask,
  deleteTask,
  moveTask,
  openTasks,
  readTodo,
  reopenTask,
  retitleTask,
  scheduledIn,
  schedule,
  searchTextOf,
  setBookmark,
  setDetails,
  setTags,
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
  expect(scheduledIn(todo)).toEqual([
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
