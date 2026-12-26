/**
 * A Todo's file (spec section 27, ADR 0007): JSON of one fixed shape, checked strictly when read,
 * and every change to a Todo as a function from one Todo to the next. Nothing here reads a clock
 * or makes an id: both are handed in.
 */
import { isDue, isStamp, nextDue, stampOf, UNITS, WEEKDAYS, type Repeat } from './due';
import { kindOf } from './notebook';

/** The newest shape of the file this Neuron reads and the one it writes. */
export const TODO_VERSION = 1;
const TYPE = 'neuron-todo';

/** One step of a Task (GLOSSARY.md, Subtask): a title and whether it is done. */
export type Subtask = {
  /** Unique in its Task, made once and never changed. */
  id: string;
  /** One line, never empty. */
  title: string;
  /** When it was ticked; none while it is not. */
  completed?: string;
};

/** One thing to do (GLOSSARY.md, Task). An Open task has no `completed`. */
export type Task = {
  /** Unique in its Todo, made once and never changed. */
  id: string;
  /** The Task title: one line, never empty. */
  title: string;
  details?: string;
  due?: string;
  repeat?: Repeat;
  /** Its Subtasks in the person's order, done ones in their places; never an empty list. */
  subtasks?: readonly Subtask[];
  /** The file names of its Attachments, each found by its name as an Embed's is; never an empty list. */
  attachments?: readonly string[];
  created: string;
  completed?: string;
};

/** What a Todo's file holds: the Open tasks first, in the person's order, then the Completed tasks, latest first. */
export type Todo = {
  tags: readonly string[];
  bookmark: boolean;
  /** When it was trashed, as Trash wrote it (ADR 0004). */
  trashed?: string;
  tasks: readonly Task[];
};

/**
 * A Todo's file as read: the Todo; or `locked`, a file that fails the check or is from a later
 * version, with what could be made out of it to show; or `unreadable`, text that is not a JSON object.
 * Only a file read without a fault is ever written to.
 */
export type TodoRead =
  | { todo: Todo; fault?: undefined }
  | { todo: Todo; fault: 'locked' }
  | { todo?: undefined; fault: 'unreadable' };

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const only = (json: Json, keys: readonly string[]) =>
  Object.keys(json).every((key) => keys.includes(key));
const isText = (value: unknown): value is string => typeof value === 'string';

/** The most a Repeat counts: every 999 days, weeks, months or years. */
export const MAX_EVERY = 999;

function isRepeat(value: unknown): value is Repeat {
  if (!isObject(value) || !only(value, ['every', 'unit', 'days', 'day'])) return false;
  const { every, unit, days, day } = value;
  if (!Number.isInteger(every) || (every as number) < 1 || (every as number) > MAX_EVERY)
    return false;
  if (!UNITS.includes(unit as Repeat['unit'])) return false;
  if (days !== undefined) {
    if (unit !== 'week' || !Array.isArray(days) || !days.length) return false;
    if (new Set(days).size !== days.length || !days.every((d) => WEEKDAYS.includes(d)))
      return false;
  }
  if (day !== undefined) {
    if (unit !== 'month' && unit !== 'year') return false;
    if (!Number.isInteger(day) || (day as number) < 1 || (day as number) > 31) return false;
  }
  return true;
}

/** Whether every one of `values` differs from the others. */
const distinct = (values: readonly unknown[]) => new Set(values).size === values.length;
const isId = (value: unknown): value is string => isText(value) && value !== '';
const isTitle = (value: unknown): value is string =>
  isText(value) && value.trim() !== '' && !/[\r\n]/.test(value);

function isSubtask(value: unknown): value is Subtask {
  if (!isObject(value) || !only(value, ['id', 'title', 'completed'])) return false;
  const { id, title, completed } = value;
  return (
    isId(id) &&
    isTitle(title) &&
    (completed === undefined || (isText(completed) && isStamp(completed)))
  );
}

/** Whether `value` can name an Attachment: a file's name alone, and no Note, Drawing or Todo's. */
export const isAttachmentName = (value: unknown): value is string =>
  isText(value) && value.trim() !== '' && !/[/\\\r\n]/.test(value) && kindOf(value) === null;

function isTask(value: unknown): value is Task {
  if (!isObject(value)) return false;
  if (
    !only(value, [
      'id',
      'title',
      'details',
      'due',
      'repeat',
      'subtasks',
      'attachments',
      'created',
      'completed',
    ])
  )
    return false;
  const { id, title, details, due, repeat, subtasks, attachments, created, completed } = value;
  return (
    isId(id) &&
    isTitle(title) &&
    (details === undefined || isText(details)) &&
    (due === undefined || (isText(due) && isDue(due))) &&
    (repeat === undefined || (due !== undefined && isRepeat(repeat))) &&
    (subtasks === undefined ||
      (Array.isArray(subtasks) &&
        subtasks.every(isSubtask) &&
        distinct(subtasks.map((subtask) => subtask.id)))) &&
    (attachments === undefined ||
      (Array.isArray(attachments) &&
        attachments.every(isAttachmentName) &&
        distinct(attachments))) &&
    isText(created) &&
    isStamp(created) &&
    (completed === undefined || (isText(completed) && isStamp(completed)))
  );
}

/** Whether `json` is exactly the shape this version writes (spec section 27, The check). */
function passes(json: Json): boolean {
  if (!only(json, ['type', 'version', 'tags', 'bookmark', 'trashed', 'tasks'])) return false;
  const { type, version, tags, bookmark, trashed, tasks } = json;
  if (type !== TYPE || version !== TODO_VERSION) return false;
  if (tags !== undefined && !(Array.isArray(tags) && tags.every((t) => isText(t) && t !== '')))
    return false;
  if (bookmark !== undefined && typeof bookmark !== 'boolean') return false;
  if (trashed !== undefined && !(isText(trashed) && !Number.isNaN(Date.parse(trashed))))
    return false;
  if (!Array.isArray(tasks) || !tasks.every(isTask)) return false;
  return distinct(tasks.map((task) => task.id));
}

/** The Open tasks as listed, then the Completed tasks, the latest completed first. */
function ordered(tasks: readonly Task[]): Task[] {
  const done = tasks.filter((task) => task.completed !== undefined);
  return [
    ...tasks.filter((task) => task.completed === undefined),
    // Stable, so two completed in the same minute keep the order the file gives them.
    ...done.toSorted((a, b) =>
      a.completed! < b.completed! ? 1 : a.completed! > b.completed! ? -1 : 0,
    ),
  ];
}

/** The text on one line: its line breaks, and the space around them, become one space. */
const unbroken = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' ');

/** Gives each entry of a list read the id its file has, or one made up for it, no two the same. */
function freshIds(kind: string) {
  const seen = new Set<string>();
  return (given: unknown, i: number): string => {
    let id = isId(given) ? given : `${kind}-${i}`;
    while (seen.has(id)) id = `${id}-${i}`;
    seen.add(id);
    return id;
  };
}

/** What can be made out of the Subtasks of a Task that failed the check. */
function salvagedSubtasks(value: unknown): Subtask[] {
  const idOf = freshIds('subtask');
  return (Array.isArray(value) ? value : []).flatMap((entry, i): Subtask[] =>
    isObject(entry) && isText(entry.title) && entry.title.trim()
      ? [
          {
            id: idOf(entry.id, i),
            title: unbroken(entry.title),
            ...(isText(entry.completed) ? { completed: entry.completed } : {}),
          },
        ]
      : [],
  );
}

/** What can be made out of a file that failed the check, to show it: each Task with a title, and whatever of the rest is as it should be. */
function salvaged(json: Json): Todo {
  const tasks = Array.isArray(json.tasks) ? json.tasks : [];
  const idOf = freshIds('task');
  return {
    tags: Array.isArray(json.tags) ? json.tags.filter(isText) : [],
    bookmark: json.bookmark === true,
    tasks: ordered(
      tasks.flatMap((value, i): Task[] => {
        if (!isObject(value) || !isText(value.title) || !value.title.trim()) return [];
        const id = idOf(value.id, i);
        const subtasks = salvagedSubtasks(value.subtasks);
        const attachments = Array.isArray(value.attachments)
          ? [...new Set(value.attachments.filter(isAttachmentName))]
          : [];
        const due = isText(value.due) && isDue(value.due) ? value.due : undefined;
        return [
          {
            id,
            title: unbroken(value.title),
            ...(isText(value.details) && value.details ? { details: value.details } : {}),
            ...(due ? { due } : {}),
            ...(due && isRepeat(value.repeat) ? { repeat: value.repeat } : {}),
            ...(subtasks.length ? { subtasks } : {}),
            ...(attachments.length ? { attachments } : {}),
            created: isText(value.created) ? value.created : '',
            ...(isText(value.completed) ? { completed: value.completed } : {}),
          },
        ];
      }),
    ),
  };
}

/** Reads a Todo's file. Opening never rewrites it (spec section 27). */
export function readTodo(text: string): TodoRead {
  let json: unknown;
  try {
    // Some apps put a byte order mark before the text, which JSON.parse refuses.
    json = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { fault: 'unreadable' };
  }
  if (!isObject(json)) return { fault: 'unreadable' };
  if (!passes(json)) return { todo: salvaged(json), fault: 'locked' };
  const tasks = (json.tasks as Task[]).map((task) => ({ ...task }));
  return {
    todo: {
      tags: [...new Set((json.tags as string[] | undefined) ?? [])],
      bookmark: json.bookmark === true,
      ...(json.trashed === undefined ? {} : { trashed: json.trashed as string }),
      tasks: ordered(tasks),
    },
  };
}

/** A Task as the file lists it: its entries in one order, the unset ones left out. */
const taskJson = ({
  id,
  title,
  details,
  due,
  repeat,
  subtasks,
  attachments,
  created,
  completed,
}: Task) => ({
  id,
  title,
  ...(details ? { details } : {}),
  ...(due ? { due } : {}),
  ...(due && repeat
    ? {
        repeat: {
          every: repeat.every,
          unit: repeat.unit,
          ...(repeat.days ? { days: repeat.days } : {}),
          ...(repeat.day === undefined ? {} : { day: repeat.day }),
        },
      }
    : {}),
  ...(subtasks?.length
    ? {
        subtasks: subtasks.map((subtask) => ({
          id: subtask.id,
          title: subtask.title,
          ...(subtask.completed ? { completed: subtask.completed } : {}),
        })),
      }
    : {}),
  ...(attachments?.length ? { attachments } : {}),
  created,
  ...(completed ? { completed } : {}),
});

/** The file of a Todo: two-space indent, written whole (spec section 27, File format). */
export const writeTodo = (todo: Todo): string =>
  `${JSON.stringify(
    {
      type: TYPE,
      version: TODO_VERSION,
      ...(todo.tags.length ? { tags: todo.tags } : {}),
      ...(todo.bookmark ? { bookmark: true } : {}),
      ...(todo.trashed === undefined ? {} : { trashed: todo.trashed }),
      tasks: ordered(todo.tasks).map(taskJson),
    },
    null,
    2,
  )}\n`;

/** A Todo with nothing in it, and its file. */
export const EMPTY_TODO: Todo = { tags: [], bookmark: false, tasks: [] };
export const BLANK_TODO = writeTodo(EMPTY_TODO);

export const openTasks = (todo: Todo) => todo.tasks.filter((task) => task.completed === undefined);
export const completedTasks = (todo: Todo) =>
  todo.tasks.filter((task) => task.completed !== undefined);
export const taskIn = (todo: Todo, id: string) => todo.tasks.find((task) => task.id === id);

/** A Task title as kept: one line, without space at its ends. */
const oneLine = (title: string) => unbroken(title).trim();

const withTasks = (todo: Todo, tasks: readonly Task[]): Todo => ({
  ...todo,
  tasks: ordered(tasks),
});
/** The Todo with the Task `id` changed by `change`; the same Todo when there is no such Task. */
const withTask = (todo: Todo, id: string, change: (task: Task) => Task): Todo =>
  taskIn(todo, id)
    ? withTasks(
        todo,
        todo.tasks.map((task) => (task.id === id ? change(task) : task)),
      )
    : todo;
/** `entry`, a Task or a Subtask, without the entries of it named. */
function without<T extends object, K extends keyof T>(entry: T, ...keys: K[]): T {
  const next = { ...entry };
  for (const key of keys) delete next[key];
  return next;
}

/** A new Task titled `title`, made at `now` with the id `id`, at the top of the Open tasks. Nothing typed adds nothing. */
export function addTask(todo: Todo, title: string, now: Date, id: string): Todo {
  const typed = oneLine(title);
  if (!typed) return todo;
  return withTasks(todo, [{ id, title: typed, created: stampOf(now) }, ...todo.tasks]);
}

/** The Task's title becomes `title`; emptied, the Task is deleted, as a Task title is required. */
export function retitleTask(todo: Todo, id: string, title: string): Todo {
  const typed = oneLine(title);
  return typed ? withTask(todo, id, (task) => ({ ...task, title: typed })) : deleteTask(todo, id);
}

/** The Task's Details become `details`, as typed; emptied, it has none. */
export const setDetails = (todo: Todo, id: string, details: string): Todo =>
  withTask(todo, id, (task) => (details.trim() ? { ...task, details } : without(task, 'details')));

/** The Task is removed for good. */
export const deleteTask = (todo: Todo, id: string): Todo =>
  taskIn(todo, id)
    ? withTasks(
        todo,
        todo.tasks.filter((task) => task.id !== id),
      )
    : todo;

/**
 * Completes the Open task `id` at `now`: it joins the top of the Completed tasks. A repeating one
 * stays, its Due date moved on, and leaves a Completed copy under `copyId` with the Due date it had
 * and no Repeat (spec section 27, Repeat).
 */
export function completeTask(todo: Todo, id: string, now: Date, copyId: string): Todo {
  const task = taskIn(todo, id);
  if (!task || task.completed !== undefined) return todo;
  const completed = stampOf(now);
  if (!task.due || !task.repeat)
    return withTasks(todo, [
      ...openTasks(todo).filter((t) => t.id !== id),
      { ...task, completed },
      ...completedTasks(todo),
    ]);
  const moved = {
    ...task,
    due: nextDue(task.due, task.repeat, now),
    // Its Subtasks are to do again; the copy keeps them as they were.
    ...(task.subtasks ? { subtasks: task.subtasks.map((s) => without(s, 'completed')) } : {}),
  };
  return withTasks(todo, [
    ...openTasks(todo).map((t) => (t.id === id ? moved : t)),
    { ...without(task, 'repeat'), id: copyId, completed },
    ...completedTasks(todo),
  ]);
}

/** Reopens the Completed task `id`: it returns to the top of the Open tasks. */
export function reopenTask(todo: Todo, id: string): Todo {
  const task = taskIn(todo, id);
  if (!task || task.completed === undefined) return todo;
  return withTasks(todo, [without(task, 'completed'), ...todo.tasks.filter((t) => t.id !== id)]);
}

/** Moves the Open task `id` to place `to` among the Open tasks, 0 the top; past either end it stops there. */
export function moveTask(todo: Todo, id: string, to: number): Todo {
  const open = openTasks(todo);
  const from = open.findIndex((task) => task.id === id);
  const at = Math.max(0, Math.min(open.length - 1, to));
  if (from === -1 || at === from) return todo;
  const rest = open.filter((task) => task.id !== id);
  return withTasks(todo, [
    ...rest.slice(0, at),
    open[from]!,
    ...rest.slice(at),
    ...completedTasks(todo),
  ]);
}

/**
 * A Repeat as kept for a Task due on `due`: weekdays in week order with weeks only, and with months
 * and years only the day of the month it aims at, which is `aimed` when the day was not chosen anew.
 */
function repeatFor(repeat: Repeat, due: string, aimed?: number): Repeat {
  const count = Math.floor(repeat.every);
  const every = Number.isFinite(count) ? Math.min(MAX_EVERY, Math.max(1, count)) : 1;
  if (repeat.unit === 'week') {
    const days = WEEKDAYS.filter((day) => repeat.days?.includes(day));
    return { every, unit: 'week', ...(days.length ? { days } : {}) };
  }
  if (repeat.unit === 'day') return { every, unit: 'day' };
  return { every, unit: repeat.unit, day: aimed ?? Number(due.slice(8, 10)) };
}

/**
 * Sets the Task's Due date and Repeat to those given, as chosen by hand; left out, each is cleared,
 * and a Repeat goes with its Due date. A monthly or yearly Repeat aims at the day chosen; a time
 * or the Repeat changed on the day the Task is already due leaves the day it aimed at.
 */
export const schedule = (
  todo: Todo,
  id: string,
  { due, repeat }: { due?: string; repeat?: Repeat },
): Todo =>
  withTask(todo, id, (task) => {
    const plain = without(task, 'due', 'repeat');
    if (!due) return plain;
    if (!repeat) return { ...plain, due };
    const aimed = task.due?.slice(0, 10) === due.slice(0, 10) ? task.repeat?.day : undefined;
    return { ...plain, due, repeat: repeatFor(repeat, due, aimed) };
  });

/** The Todo with the Subtasks of the Task `id` changed by `change`; the same Todo when that changes none. */
function withSubtasks(
  todo: Todo,
  id: string,
  change: (subtasks: readonly Subtask[]) => readonly Subtask[],
): Todo {
  const before = taskIn(todo, id)?.subtasks ?? [];
  const subtasks = change(before);
  if (subtasks.length === before.length && subtasks.every((s, i) => s === before[i])) return todo;
  return withTask(todo, id, (task) =>
    subtasks.length ? { ...task, subtasks } : without(task, 'subtasks'),
  );
}

/**
 * A new Subtask of the Task `id`, titled `title`, with the id `subtaskId`: under its Subtask `after`,
 * or last when that is left out or gone. Nothing typed adds nothing.
 */
export function addSubtask(
  todo: Todo,
  id: string,
  title: string,
  subtaskId: string,
  after?: string,
): Todo {
  const typed = oneLine(title);
  if (!typed) return todo;
  return withSubtasks(todo, id, (subtasks) => {
    const at = subtasks.findIndex((s) => s.id === after);
    return subtasks.toSpliced(at < 0 ? subtasks.length : at + 1, 0, {
      id: subtaskId,
      title: typed,
    });
  });
}

/** The Subtask is removed for good. */
export const deleteSubtask = (todo: Todo, id: string, subtaskId: string): Todo =>
  withSubtasks(todo, id, (subtasks) => subtasks.filter((s) => s.id !== subtaskId));

/** The Subtask's title becomes `title`; emptied, the Subtask is deleted. */
export function retitleSubtask(todo: Todo, id: string, subtaskId: string, title: string): Todo {
  const typed = oneLine(title);
  if (!typed) return deleteSubtask(todo, id, subtaskId);
  return withSubtasks(todo, id, (subtasks) =>
    subtasks.map((s) => (s.id === subtaskId ? { ...s, title: typed } : s)),
  );
}

/** Ticks the Subtask, done at `now`, or unticks a done one. It stays in its place. */
export const tickSubtask = (todo: Todo, id: string, subtaskId: string, now: Date): Todo =>
  withSubtasks(todo, id, (subtasks) =>
    subtasks.map((s) =>
      s.id !== subtaskId
        ? s
        : s.completed === undefined
          ? { ...s, completed: stampOf(now) }
          : without(s, 'completed'),
    ),
  );

/** Moves the Subtask to place `to` among its Task's, 0 the top; past either end it stops there. */
export const moveSubtask = (todo: Todo, id: string, subtaskId: string, to: number): Todo =>
  withSubtasks(todo, id, (subtasks) => {
    const from = subtasks.findIndex((s) => s.id === subtaskId);
    const at = Math.max(0, Math.min(subtasks.length - 1, to));
    if (from === -1 || at === from) return subtasks;
    return subtasks.toSpliced(from, 1).toSpliced(at, 0, subtasks[from]!);
  });

/** The files named are Attachments of the Task too, each once whatever its case, as names are looked up. */
export function addAttachments(todo: Todo, id: string, names: readonly string[]): Todo {
  const attachments = [...(taskIn(todo, id)?.attachments ?? [])];
  const before = attachments.length;
  for (const name of names)
    if (!attachments.some((a) => a.toLowerCase() === name.toLowerCase())) attachments.push(name);
  return attachments.length === before
    ? todo
    : withTask(todo, id, (task) => ({ ...task, attachments }));
}

/** The file `name` is no longer an Attachment of the Task. The file itself is left alone. */
export function removeAttachment(todo: Todo, id: string, name: string): Todo {
  if (!taskIn(todo, id)?.attachments?.includes(name)) return todo;
  return withTask(todo, id, (task) => {
    const attachments = task.attachments!.filter((a) => a !== name);
    return attachments.length ? { ...task, attachments } : without(task, 'attachments');
  });
}

/** The Todo's Tags become `tags`, once each. */
export const setTags = (todo: Todo, tags: readonly string[]): Todo => ({
  ...todo,
  tags: [...new Set(tags)],
});

export const setBookmark = (todo: Todo, bookmark: boolean): Todo => ({ ...todo, bookmark });

/** A Scheduled task as the Notebook index keeps it: enough to list it and find it in its Todo. */
export type Scheduled = Pick<Task, 'id' | 'title' | 'due' | 'repeat'> & {
  due: string;
  /** Its Todo's file failed its check, so nothing in it can change. */
  locked?: true;
};

/** The Scheduled tasks of each Todo that has any, by its path, and whether every Todo has been read for them. */
export type ScheduledTodos = {
  tasks: Record<string, readonly Scheduled[]>;
  complete: boolean;
};

/** The Scheduled tasks of a Todo as read: its Open tasks with a Due date, in their order. */
export const scheduledIn = ({ todo = EMPTY_TODO, fault }: Pick<TodoRead, 'todo' | 'fault'>) =>
  openTasks(todo).flatMap(({ id, title, due, repeat }): Scheduled[] =>
    due
      ? [{ id, title, due, ...(repeat ? { repeat } : {}), ...(fault ? { locked: true } : {}) }]
      : [],
  );

/** What Search reads of a Todo: every Task title, its Details, its Subtasks and its Attachments' names, one Task after another. */
export const searchTextOf = (todo: Todo): string =>
  todo.tasks
    .flatMap((task) => [
      task.title,
      ...(task.details ? [task.details] : []),
      ...(task.subtasks ?? []).map((subtask) => subtask.title),
      ...(task.attachments ?? []),
    ])
    .join('\n');
