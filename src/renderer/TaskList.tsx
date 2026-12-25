import { ChevronDown, ChevronRight, GripVertical, Plus } from 'lucide-react';
import type { RegisterableHotkeyChord } from '@tanstack/react-hotkeys';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type PointerEvent,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import {
  BLANK_TODO,
  addAttachments,
  addSubtask,
  addTask,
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
  schedule,
  setDetails,
  setTags,
  taskIn,
  tickSubtask,
  type Subtask,
  type Task,
  type Todo,
  EMPTY_TODO,
} from '../shared/todo';
import type { FileChanges } from '../shared/changes';
import { isOverdue, nextTurn } from '../shared/due';
import { titleOf } from '../shared/notebook';
import { AttachmentChips, type FindFile } from './AttachmentChips';
import type { autosave } from './autosave';
import type { OpenTaskList } from './commands';
import { typeName } from './explorer';
import { DueChip, DueRow } from './DuePicker';
import type { MenuEntry, MenuState } from './RowMenu';
import { TagRow } from './TagRow';
import { DotsMenu, RightClickMenu } from './TaskMenu';
import { fileOf, subtaskId, taskId, type OpenTodos } from './todos';
import { Toolbar } from './Toolbar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

type Props = {
  path: string;
  /** Its Pane has the focus. */
  focused: boolean;
  /** The Open todos: the Tasks that show here, and in the other Pane when it shows the same Todo. */
  todos: OpenTodos;
  saver: ReturnType<typeof autosave>;
  /** A New Todo with no file yet. */
  unwritten: boolean;
  /** An archived or trashed Todo: nothing in it can change. */
  readOnly?: boolean;
  /** The file cannot be read at all: its Tab closes. */
  onUnreadable: (path: string) => void;
  /** A Title typed, on Enter or leaving the Title: it names a new Todo, answering with the path it takes, and renames a written one. */
  onTitle: (path: string, title: string) => string | void;
  /** This Task list while it shows, for the Task Commands. */
  listRef: RefObject<OpenTaskList | null>;
  /** Runs the Command `name`. */
  onCommand: (name: string) => void;
  /** The Shortcut of the Command `name`, when it has one that works. */
  shortcutOf: (name: string) => RegisterableHotkeyChord | undefined;
  /** Whether ⌘ is held, when a Task's menu shows its Shortcuts, and word of that menu opening and closing. */
  menu: MenuState;
  findFile: FindFile;
  /** Reads which files the Notebook has: `findFile` goes by them once it resolves. */
  readFiles: () => Promise<unknown>;
  /** Neuron added or deleted Attachments: `findFile` goes by `files` once it returns. */
  onAttached: (files: FileChanges) => void;
  /** The files that could not be made Attachments, by name. */
  onRefused: (names: string[]) => void;
};

/** What a Task takes: its box reaches past the column into the gutter, where the handle sits. */
const BLOCK = '-mr-2 -ml-7 rounded-row';
const LINE = 'group/row relative flex items-start gap-2.5 pr-2';
/** A row of the list, in its block. */
const ROW = cn(LINE, 'py-1.5 pl-7');
/** A Subtask's: tighter, and one checkbox and gap further in. */
const SUBROW = cn(LINE, 'rounded-row py-[3px] pl-[54px]');
/** Holds a 16px box or icon at the middle of the first line of the text beside it. */
const LEAD = 'flex h-[1lh] shrink-0 items-center';
const BOX = 'size-4';
/** The Completed section's row: 30px, its words at 13px, which a button would take from around it. */
const FOLD = cn(BLOCK, ROW, 'mt-4 h-[30px] items-center py-0');
const CHEVRON = {
  size: 14,
  strokeWidth: 2,
  'aria-hidden': true,
  className: 'mx-px text-pencil',
} as const;

/** The milliseconds from this moment until a chip worded at `now` reads differently. */
const untilTurn = (dues: string[], now: Date) => nextTurn(dues, now).getTime() - Date.now();

/**
 * A Task, or a Subtask of it; `DRAFT` is the one being added, which has no id yet. `attachment` when
 * it is one of the Task's chips that has the focus.
 */
type Place = { task: string; sub?: string; attachment?: string };
const DRAFT = '';
const same = (a: Place | null, b: Place) => a?.task === b.task && a.sub === b.sub;

/** How long typing rests before it is kept, as a Note's is. */
const REST = 1000;

type FieldProps = {
  /** As the Todo has it. */
  value: string;
  /** What was typed, once the field is left or Enter ends the edit; never the value it had. */
  onCommit: (text: string) => void;
  /** In Details Enter starts a new line. A title is one line, and Enter ends the edit. */
  field: 'title' | 'details' | 'subtask';
  /** Enter ended the edit of a title that was not emptied; left out, the cursor leaves the field. */
  onEnter?: () => void;
  /** An emptied field is kept as typed while the window is away, where leaving it is no decision. */
  required?: boolean;
  /** What is typed in it already, as it first shows. */
  carried?: string;
  /** Set, while it holds typing, to what hands that on with the cursor staying where it is; `letGo` as in `OpenTaskList`. */
  keeperRef: RefObject<((letGo?: boolean) => void) | null>;
  label: string;
  placeholder?: string;
  className?: string;
};

/**
 * A title or a Task's Details, edited in place. What is typed is the field's own until the edit
 * ends or the typing rests for a second, so Command+Z in it takes back typing as in any field; the
 * Todo's undo takes over once nothing typed is left. It follows the Todo, but never under the
 * person typing in it.
 */
function Field({
  value,
  onCommit,
  field,
  onEnter,
  required,
  carried,
  keeperRef,
  label,
  placeholder,
  className,
}: FieldProps) {
  const lines = field === 'details';
  const [draft, setDraft] = useState<string | null>(carried ?? null);
  /** `text` as the Todo would have it: a title without the space being typed at its end. */
  const worded = (text: string) => (lines ? text : text.trim());
  // Typing already handed on follows the Todo again, as when an undo takes it back.
  const [was, setWas] = useState(value);
  if (was !== value) {
    setWas(value);
    if (draft !== null && worded(draft) === was) setDraft(null);
  }
  const latest = useRef({ draft, value, onCommit });
  useEffect(() => {
    latest.current = { draft, value, onCommit };
  });
  const idle = useRef<number | undefined>(undefined);
  /** Takes what is typed out of the field, which shows the Todo again. */
  const take = () => {
    window.clearTimeout(idle.current);
    const { draft } = latest.current;
    if (draft === null) return null;
    keeperRef.current = null;
    latest.current.draft = null;
    setDraft(null);
    return draft;
  };
  const commit = () => {
    const { value, onCommit } = latest.current;
    const draft = take();
    if (draft !== null && worded(draft) !== value) onCommit(draft);
  };
  const keep = (letGo = false) => {
    const { draft, value, onCommit } = latest.current;
    if (draft === null) return;
    // An emptied title is still being typed: emptying it deletes only once the edit ends.
    if (!lines && !draft.trim()) return letGo ? void take() : undefined;
    if (letGo || worded(draft) === draft) return commit();
    // A space at the end is mid-word: what is before it is kept, and the space stays as typed.
    if (worded(draft) !== value) onCommit(draft);
  };
  // A Tab switched or the Todo put away mid-edit: what was typed is kept as if the field were left.
  useEffect(() => () => commit(), []); // oxlint-disable-line react-hooks/exhaustive-deps -- reads the latest through a ref
  const dirty = draft !== null && worded(draft) !== value;
  return (
    <Textarea
      className={className}
      aria-label={label}
      aria-multiline={lines}
      placeholder={placeholder}
      data-field={field}
      data-stop
      // Command+Z here is the field's own while it holds typing.
      data-dirty={dirty || undefined}
      value={draft ?? value}
      onChange={(e) => {
        const typed = lines ? e.currentTarget.value : e.currentTarget.value.replace(/\r?\n/g, ' ');
        latest.current.draft = typed;
        setDraft(typed);
        keeperRef.current = keep;
        // Saved a second after the last key, as typing in a Note is (spec section 16), so a change
        // from outside meets it as unsaved.
        window.clearTimeout(idle.current);
        idle.current = window.setTimeout(keep, REST);
      }}
      onBlur={() => {
        // Another app came to the front: an emptied Task title is still being typed.
        if (required && !document.hasFocus() && !latest.current.draft?.trim()) return;
        commit();
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        const ends = e.key === 'Escape' || (e.key === 'Enter' && !lines);
        if (!ends || e.metaKey || e.ctrlKey || e.altKey) return;
        // Enter and Esc end the edit, keeping what was typed; the next Esc puts the Todo away.
        e.preventDefault();
        commit();
        if (onEnter && e.key === 'Enter' && e.currentTarget.value.trim()) onEnter();
        else e.currentTarget.blur();
      }}
    />
  );
}

/**
 * The Subtask being added: a field that takes the cursor, and is no part of the Todo until it ends
 * with something typed. What is typed is in `textRef`, for the Commands that act on it. `onRest` is
 * called a second after the last key. `onEnd` is told that Enter ended it, that the cursor left it, or
 * that it went with the list it was in.
 */
function DraftField({
  textRef,
  onRest,
  onEnd,
}: {
  textRef: RefObject<string>;
  onRest: () => void;
  onEnd: (how: 'enter' | 'left' | 'gone') => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [typed, setTyped] = useState('');
  const told = useRef({ onRest, onEnd });
  useEffect(() => {
    told.current = { onRest, onEnd };
  });
  const idle = useRef<number | undefined>(undefined);
  /** Starts the wait for the typing to rest anew. */
  const rest = () => {
    window.clearTimeout(idle.current);
    idle.current = window.setTimeout(() => told.current.onRest(), REST);
  };
  useEffect(() => {
    field.current!.focus();
    return () => {
      window.clearTimeout(idle.current);
      told.current.onEnd('gone');
    };
  }, []);
  return (
    <Textarea
      ref={field}
      aria-label="New subtask"
      aria-multiline={false}
      placeholder="Subtask"
      data-field="subtask"
      data-draft
      data-stop
      data-own-undo
      value={typed}
      onChange={(e) => {
        textRef.current = e.currentTarget.value.replace(/\r?\n/g, ' ');
        setTyped(textRef.current);
        // A letter being composed is not typed yet, and the field must stay for it.
        if (!(e.nativeEvent as InputEvent).isComposing) rest();
      }}
      onCompositionStart={() => window.clearTimeout(idle.current)}
      onCompositionEnd={rest}
      onBlur={() => onEnd('left')}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || (e.key !== 'Escape' && e.key !== 'Enter')) return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        // With nothing typed Enter is the way out, as Esc always is.
        if (e.key === 'Enter' && textRef.current.trim()) onEnd('enter');
        else e.currentTarget.blur();
      }}
    />
  );
}

/** The Task list (spec section 27): a Todo's Title, its Tags and its Tasks, in a Pane's column. */
export function TaskList({
  path,
  focused,
  todos,
  saver,
  unwritten,
  readOnly = false,
  onUnreadable,
  onTitle,
  listRef,
  onCommand,
  shortcutOf,
  menu,
  findFile,
  readFiles,
  onAttached,
  onRefused,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const adder = useRef<HTMLInputElement>(null);
  const shown = useSyncExternalStore(
    useCallback((listener: () => void) => todos.subscribe(path, listener), [todos, path]),
    () => todos.get(path),
  );
  const todo = shown?.todo ?? EMPTY_TODO;
  const fault = shown?.fault ?? null;
  /** Whether anything here can change. */
  const can = !readOnly && shown !== undefined && fault === null;
  const open = openTasks(todo);
  const completed = completedTasks(todo);

  // The file is read once for as long as the Todo stays open; after that the Open todos hold it.
  useEffect(() => {
    if (todos.get(path)) return;
    if (unwritten) return todos.loaded(path, BLANK_TODO);
    let current = true;
    window.neuron.readTodo(path).then(
      (text) => {
        if (!current || todos.get(path)) return;
        todos.loaded(path, text);
        saver.opened(path, fileOf(text));
      },
      () => current && onUnreadable(path),
    );
    return () => {
      current = false;
    };
  }, [path, unwritten, todos, saver, onUnreadable]);
  // Switching Tab, Esc, closing the Tab: saved at once.
  useEffect(() => () => void saver.save(), [saver]);

  // The chips change by themselves as time passes: at midnight, and when a due time arrives. The
  // Mac may have slept past either, so the window coming back to the front counts too.
  const [now, setNow] = useState(() => new Date());
  const dues = open.flatMap((task) => task.due ?? []).join(' ');
  useEffect(() => {
    const tick = () => setNow(new Date());
    // A timer set for longer than a day would only drift; the next turn is never further off.
    const timer = setTimeout(tick, untilTurn(dues ? dues.split(' ') : [], now));
    window.addEventListener('focus', tick);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', tick);
    };
  }, [dues, now]);

  // A file put in the Notebook or taken out of it in Finder is noticed as the Todo opens and as the
  // window comes back to the front: main watches Notes, Drawings and Todos, not every other file.
  // So is one a Task names that is not among them, as when another Mac attached it. One attached
  // here is among them already, and nothing is read for it.
  const attached = todo.tasks.flatMap((task) => task.attachments ?? []);
  const missing = attached.filter((name) => findFile(name) === null).join('/');
  const opening = shown?.opening;
  const read = useEffectEvent(() => {
    if (attached.length) void readFiles();
  });
  useEffect(() => read(), [opening, path]); // a Folder renamed may hold the files as well
  useEffect(() => {
    if (missing) read();
  }, [missing]);
  useEffect(() => {
    const onFocus = () => read();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  // A press moves the focus at once, and what that adds or takes away must wait for its release: a
  // checkbox pushed out from under the pointer before then would never be clicked.
  // A menu open on a row keeps the rows still too, until it closes.
  const pressed = useRef(false);
  const menuOpen = useRef(false);
  const waiting = useRef<(() => void)[]>([]);
  const settle = (change: () => void) => {
    if (pressed.current || menuOpen.current) waiting.current.push(change);
    else change();
  };
  /** Makes the changes that waited, once nothing holds the rows still. */
  const [settled] = useState(() => () => {
    if (pressed.current || menuOpen.current) return;
    for (const change of waiting.current.splice(0)) change();
  });
  useEffect(() => {
    const release = (e: Event) => {
      if (e.type === 'blur' && e.target !== window) return; // a field left, not the window
      setTimeout(() => {
        pressed.current = false;
        settled();
      });
    };
    const ends = ['pointerup', 'pointercancel', 'blur'] as const;
    for (const type of ends) window.addEventListener(type, release, true);
    return () => {
      for (const type of ends) window.removeEventListener(type, release, true);
    };
  }, [settled]);

  /**
   * The current Task, or the current Subtask of it: the one last focused, which the Task Commands
   * act on. The row of a current Task shows its empty lines.
   */
  const [current, setCurrent] = useState<Place | null>(null);
  const currentRef = useRef<Place | null>(null);
  const mark = (at: Place | null) => {
    currentRef.current = at;
    settle(() => setCurrent(currentRef.current));
  };
  /** Makes a Task or Subtask current for the menu opening on it; its row changes only once that closes. */
  const aim = (at: Place) => {
    currentRef.current = at;
  };
  const onMenuOpenChange = menu.onOpenChange;
  const rowMenu: MenuState = {
    held: menu.held,
    onOpenChange: useCallback(
      (open: boolean) => {
        menuOpen.current = open;
        if (!open) {
          waiting.current.push(() => setCurrent(currentRef.current));
          settled();
        }
        onMenuOpenChange(open);
      },
      [onMenuOpenChange, settled],
    ),
  };
  /** The Task whose picker is open. */
  const [picking, setPicking] = useState<string | null>(null);
  /** Where the Subtask being added sits: under the Subtask `after` of `task`, or last. */
  const [adding, setAdding] = useState<{ task: string; after?: string } | null>(null);
  /** What is typed in it. */
  const typed = useRef('');
  /** What a Subtask just kept mid-typing was typed as: its row goes on with that, a space at the end too. */
  const [carried, setCarried] = useState<{ sub: string; text: string } | null>(null);
  /** Hands on what the field being typed in holds; null when none holds anything. */
  const keeperRef = useRef<((letGo?: boolean) => void) | null>(null);
  /** The Completed section, folded each time a Todo is opened. */
  const [unfolded, setUnfolded] = useState(false);
  const [was, setWas] = useState(opening);
  if (was !== opening) {
    // Another Todo's Tab was shown in this Pane: back on this one, it starts afresh.
    setWas(opening);
    setUnfolded(false);
    setPicking(null);
    setAdding(null);
    setCurrent(null);
  }
  useEffect(
    () => () => {
      currentRef.current = null;
    },
    [opening],
  );
  // The Task being given a Subtask went, undone or in a reload: neither comes back with it.
  if (adding && !open.some((task) => task.id === adding.task)) setAdding(null);

  /** The row that takes the focus once the list shows its change; null for "Add a task". */
  const wanted = useRef<{ at: Place | null; cursor?: [number, number] } | null>(null);
  const want = (at: Place | null) => {
    wanted.current = { at };
  };
  /** A Task's own row, without its Subtasks, or a Subtask's. */
  const rowOf = ({ task, sub }: Place) =>
    root.current?.querySelector<HTMLElement>(
      `[data-task="${CSS.escape(task)}"] ${sub === undefined ? '[data-row]' : `[data-subtask="${CSS.escape(sub)}"]`}`,
    ) ?? null;
  /** Puts the cursor at `cursor` in the row's title, or at its end, or on a Completed task's checkbox. */
  const focusRow = (at: Place | null, cursor?: [number, number]) => {
    const row = at && rowOf(at);
    if (!row) return adder.current?.focus();
    const field = row.querySelector<HTMLTextAreaElement>('textarea');
    if (!field) return row.querySelector<HTMLElement>('[role="checkbox"]')?.focus();
    field.focus();
    const end = field.value.length;
    field.setSelectionRange(...(cursor ?? [end, end]));
  };
  useLayoutEffect(() => {
    const { at, cursor } = wanted.current ?? {};
    if (at === undefined) return;
    wanted.current = null;
    // A row that kept the focus through the change keeps its cursor too.
    if (at && rowOf(at)?.contains(document.activeElement)) return;
    focusRow(at, cursor);
  });

  const change = (edit: (todo: Todo) => Todo) => todos.change(path, edit);
  /** The entry that takes the focus when `id` leaves `list`: the next one, else the one before. */
  const neighbour = (list: readonly { id: string }[], id: string) => {
    const at = list.findIndex((entry) => entry.id === id);
    return (list[at + 1] ?? list[at - 1])?.id;
  };
  /** Marks the Task or Subtask at `at`, null for none, and gives it the focus. */
  const go = (at: Place | null) => {
    want(at);
    mark(at);
  };
  const taskAt = (task: string | undefined) => (task === undefined ? null : { task });

  /** Opens an empty Subtask under the Subtask `after`, or last. */
  const startSubtask = (task: string, after?: string) => {
    typed.current = '';
    setAdding({ task, after });
    mark({ task, sub: DRAFT });
  };
  /** Ends the Subtask being added: it joins the Todo if something is typed, and is gone if not. Says its id. */
  const endDraft = (how: 'enter' | 'left' | 'gone') => {
    if (!adding) return undefined;
    const { task, after } = adding;
    const text = typed.current;
    typed.current = '';
    const id = subtaskId(todos.get(path)?.todo ?? EMPTY_TODO, task);
    const added = change((todo) => addSubtask(todo, task, text, id, after)) ? id : undefined;
    if (how === 'gone') return added;
    if (how === 'enter') {
      startSubtask(task, added);
      return added;
    }
    // Another app came to the front: an empty one is still being typed, and one with words in it is
    // kept as a field left is, its cursor there on the way back.
    const away = !document.hasFocus();
    if (away && !added) return undefined;
    if (away) want({ task, sub: added });
    if (same(currentRef.current, { task, sub: DRAFT })) mark({ task, sub: added });
    // Its row is the kept Subtask's from now on; an empty one leaves a gap to close.
    if (added) setAdding(null);
    else settle(() => setAdding((now) => (now === adding ? null : now)));
    return added;
  };
  /** The Subtask being added joins the Todo as typed so far, and the typing goes on in it. */
  const keepDraft = () => {
    const text = typed.current;
    if (!adding || !text.trim()) return;
    const { task } = adding;
    const field = rowOf({ task, sub: DRAFT })?.querySelector('textarea');
    const cursor: [number, number] = [
      field?.selectionStart ?? text.length,
      field?.selectionEnd ?? text.length,
    ];
    // In one go, so no key falls between the two fields.
    flushSync(() => {
      const sub = endDraft('left');
      if (sub === undefined) return;
      setCarried({ sub, text });
      wanted.current = { at: { task, sub }, cursor };
    });
  };
  const subtasksOf = (task: string) =>
    taskIn(todos.get(path)?.todo ?? EMPTY_TODO, task)?.subtasks ?? [];
  /**
   * The current Task or Subtask while it is there to act on: an undo, the other Pane or another Mac
   * may have taken it, or completed its Task, under which no Subtask changes. A Command meant for a
   * Subtask never falls to its Task.
   */
  const present = (): Place | null => {
    const at = currentRef.current;
    const task = at && taskIn(todos.get(path)?.todo ?? EMPTY_TODO, at.task);
    if (!task) return null;
    if (at.sub === undefined) {
      const { attachment } = at;
      const removable = task.completed === undefined && task.attachments?.includes(attachment!);
      return removable ? at : { task: at.task };
    }
    if (task.completed !== undefined) return null;
    return at.sub === DRAFT || subtasksOf(at.task).some((s) => s.id === at.sub) ? at : null;
  };
  /** What a Task Command acts on: as `present`, a draft first kept. Null when it has nothing typed. */
  const acting = (): Place | null => {
    const at = present();
    if (at?.sub !== DRAFT) return at;
    if (!typed.current.trim()) return null; // still being typed
    const sub = endDraft('left');
    return sub === undefined ? null : { task: at.task, sub };
  };

  const complete = (at: Place) => {
    const { task: id, sub } = at;
    if (sub !== undefined) {
      if (change((todo) => tickSubtask(todo, id, sub, new Date()))) go(at);
      return;
    }
    const next = neighbour(open, id);
    if (!change((todo) => completeTask(todo, id, new Date(), taskId(todo)))) return;
    // A repeating Task stays, due again; any other leaves the Open tasks.
    const stays = taskIn(todos.get(path)!.todo, id)?.completed === undefined;
    go(taskAt(stays ? id : next));
  };
  const reopen = (id: string) => {
    if (change((todo) => reopenTask(todo, id))) go({ task: id });
  };
  const remove = ({ task: id, sub }: Place) => {
    if (sub !== undefined) {
      const next = neighbour(subtasksOf(id), sub);
      if (change((todo) => deleteSubtask(todo, id, sub))) go({ task: id, sub: next });
      return;
    }
    const task = taskIn(todo, id);
    if (!task) return;
    const next = neighbour(task.completed === undefined ? open : completed, id);
    if (change((todo) => deleteTask(todo, id))) go(taskAt(next));
  };
  const move = (at: Place, by: -1 | 1) => {
    const list = at.sub === undefined ? open : subtasksOf(at.task);
    const from = list.findIndex((entry) => entry.id === (at.sub ?? at.task));
    if (from >= 0 && change((todo) => moved(todo, at, from + by))) want(at);
  };
  /** `todo` with the Task or Subtask at `at` in place `to` among its own. */
  const moved = (todo: Todo, { task, sub }: Place, to: number) =>
    sub === undefined ? moveTask(todo, task, to) : moveSubtask(todo, task, sub, to);
  const retitle = (at: Place, text: string) => {
    // Emptied, it goes; left by a click elsewhere, the focus is already where the click put it. No
    // Command meant for an emptied Subtask is left to act on its Task.
    if (!text.trim() && same(currentRef.current, at)) mark(null);
    change((todo) =>
      at.sub === undefined
        ? retitleTask(todo, at.task, text)
        : retitleSubtask(todo, at.task, at.sub, text),
    );
  };
  /** Asks for files and makes them Attachments of the Task. */
  const attach = async (id: string) => {
    go({ task: id }); // the cursor is in the Task again once the Mac's dialog is gone
    const chosen = await window.neuron.chooseAttachments(path);
    if (!chosen) return;
    // Found before they show, so no chip starts out as one whose file is missing.
    onAttached(chosen.files);
    // The Todo may have been renamed or moved meanwhile, or closed; its Task completed or deleted.
    const at = opening === undefined ? undefined : todos.pathOf(opening);
    const now = at === undefined ? undefined : todos.get(at);
    const task = now && !now.fault ? taskIn(now.todo, id) : undefined;
    const takes = at !== undefined && task !== undefined && task.completed === undefined;
    if (takes) todos.change(at, (todo) => addAttachments(todo, id, chosen.names));
    // Said in the same step as the change, so a window closed next leaves both or neither.
    const gone = await window.neuron.settleAttachments(chosen.id, takes);
    if (gone) onAttached(gone);
    const refused = takes ? chosen.failed : [...chosen.names, ...chosen.failed];
    if (refused.length) onRefused(refused);
  };
  /** Undo and redo; the cursor goes to the Task when they take the Subtask it was in. */
  const goBack = (by: 'undo' | 'redo') => {
    todos[by](path);
    const at = currentRef.current;
    if (!at?.sub || present()) return;
    if (taskIn(todos.get(path)?.todo ?? EMPTY_TODO, at.task)?.completed === undefined)
      go({ task: at.task });
  };

  // The Task Commands, run from the palette or by their Shortcuts, act on the current Task.
  const actions = {
    present,
    keep: () => (adding ? keepDraft() : keeperRef.current?.()),
    letGo: () => {
      keepDraft();
      keeperRef.current?.(true);
    },
    complete: () => {
      const at = acting();
      if (at) complete(at);
    },
    remove: () => {
      const at = present();
      if (at?.sub !== DRAFT) return at ? remove(at) : undefined;
      // The one being added goes, whatever is typed in it, never its Task.
      typed.current = '';
      setAdding(null);
      go({ task: at.task });
    },
    move: (by: -1 | 1) => {
      const at = acting();
      if (at) move(at, by);
    },
    setDue: () => {
      const at = present();
      if (!at) return;
      mark({ task: at.task });
      setPicking(at.task);
    },
    addSubtask: () => {
      const at = present();
      if (!at) return;
      acting(); // the one being typed is kept first
      startSubtask(at.task, subtasksOf(at.task).at(-1)?.id);
    },
    addAttachment: () => {
      const at = present();
      if (at) void attach(at.task);
    },
    removeAttachment: () => {
      const { task, attachment } = present() ?? {};
      if (task === undefined || attachment === undefined) return;
      if (change((todo) => removeAttachment(todo, task, attachment))) go({ task });
    },
  };
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });
  useEffect(() => {
    const list: OpenTaskList = {
      task: () => {
        const at = latest.current.present();
        const task = at && taskIn(todos.get(path)?.todo ?? EMPTY_TODO, at.task);
        if (!task) return null;
        // One being added counts once something is typed: until then it is not there to act on.
        const sub =
          at.sub === DRAFT
            ? typed.current.trim() && { completed: undefined }
            : task.subtasks?.find((subtask) => subtask.id === at.sub);
        return {
          id: task.id,
          open: task.completed === undefined,
          ...(sub && { subtask: { open: sub.completed === undefined } }),
          ...(at.attachment !== undefined && { attachment: at.attachment }),
        };
      },
      path,
      readOnly: !can,
      keep: () => latest.current.keep(),
      letGo: () => latest.current.letGo(),
      complete: () => latest.current.complete(),
      remove: () => latest.current.remove(),
      move: (by) => latest.current.move(by),
      setDue: () => latest.current.setDue(),
      addSubtask: () => latest.current.addSubtask(),
      addAttachment: () => latest.current.addAttachment(),
      removeAttachment: () => latest.current.removeAttachment(),
    };
    listRef.current = list;
    return () => {
      if (listRef.current === list) listRef.current = null;
    };
  }, [listRef, todos, path, can]);

  // Switch Pane or a click brings the focus here; a New Todo opens with its Title ready to type over.
  useEffect(() => {
    if (!focused || root.current!.contains(document.activeElement)) return;
    if (unwritten) title.current?.select();
    else root.current!.focus();
  }, [focused, unwritten, path]);

  /** The fields Up and Down move between, top to bottom: "Add a task", then each Task's title and the Details it has. */
  const stops = () =>
    [...root.current!.querySelectorAll<HTMLElement>('[data-stop]')].filter(
      (el) => !(el instanceof HTMLTextAreaElement && el.dataset.field === 'details' && !el.value),
    );
  /** Moves the cursor from the field `from` to the one above (`-1`) or below it. */
  const step = (from: HTMLElement, by: -1 | 1) => {
    const all = stops();
    const to = all[all.indexOf(from) + by];
    if (!to) return;
    to.focus();
    if (to instanceof HTMLTextAreaElement || to instanceof HTMLInputElement) {
      // Coming down, the cursor lands at the start; coming up, at the end.
      const at = by > 0 ? 0 : to.value.length;
      to.setSelectionRange(at, at);
    }
  };

  // The keys of the Task list (spec section 27), heard on the window so they work with the cursor in no field.
  const keys = useRef<(e: KeyboardEvent) => void>(undefined);
  useEffect(() => {
    keys.current = (e) => {
      if (e.defaultPrevented || e.isComposing || !root.current) return;
      const target = e.target as HTMLElement;
      const inside = root.current.contains(target);
      // A key typed in the palette, a picker or the other Pane is theirs.
      if (!inside && target !== document.body) return;
      const mod = e.metaKey && !e.ctrlKey && !e.altKey;
      if (mod && e.key.toLowerCase() === 'z') {
        // In a field that holds typing, and in the Title and the tag field, it is the field's own.
        // "Add a task" and the tag field with nothing typed have nothing of their own to take back.
        const own = target.closest('[data-own-undo]') && (target as HTMLInputElement).value;
        if (inside && (target.dataset.dirty || own)) return;
        e.preventDefault();
        return goBack(e.shiftKey ? 'redo' : 'undo');
      }
      if (mod && !e.shiftKey && e.key === 'Enter') {
        const at = present();
        if (!can || !at || taskIn(todo, at.task)?.completed !== undefined) return;
        e.preventDefault();
        // What is being typed in it is kept first.
        if (inside && target.dataset.field && at.sub !== DRAFT) target.blur();
        return actions.complete();
      }
      if (
        (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey
      )
        return;
      const by = e.key === 'ArrowUp' ? -1 : 1;
      if (!inside || !target.dataset.stop) {
        // No field has the cursor: the arrows start from the current Task, or from the top.
        if (inside && target !== root.current) return; // a checkbox or a button keeps its own keys
        e.preventDefault();
        const all = stops();
        const from =
          currentRef.current &&
          rowOf(currentRef.current)?.querySelector<HTMLElement>('[data-stop]');
        if (from) step(from, by);
        else all[0]?.focus();
        return;
      }
      if (target instanceof HTMLInputElement) {
        e.preventDefault();
        return step(target, by);
      }
      // On its first line Up puts the cursor at the very start, and on its last Down at the very end:
      // a cursor found there after the key has passed out of the text, and moves on to the next Task.
      const field = target as HTMLTextAreaElement;
      setTimeout(() => {
        if (document.activeElement !== field || field.selectionStart !== field.selectionEnd) return;
        if (field.selectionStart === (by < 0 ? 0 : field.value.length)) step(field, by);
      });
    };
  });
  useEffect(() => {
    if (!focused) return;
    const onKey = (e: KeyboardEvent) => keys.current?.(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focused]);

  /** A handle pressed: the Task or Subtask and the place among its own it would drop at, until its release. */
  const [drag, setDrag] = useState<{ at: Place; to: number } | null>(null);
  const startDrag = (e: PointerEvent<HTMLElement>, grabbedAt: Place) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no text is selected on the way
    let at = grabbedAt;
    // A Subtask being added is kept or gone first: it has no place of its own to be passed at.
    if (adding) {
      if (at.sub === DRAFT && !typed.current.trim()) return;
      const added = endDraft('left');
      flushSync(() => setAdding(null));
      if (at.sub === DRAFT) at = { task: at.task, sub: added };
    }
    const list = at.sub === undefined ? open : subtasksOf(at.task);
    const rows = list.map((entry) =>
      at.sub === undefined
        ? rowOf({ task: entry.id })?.closest('[data-task]')
        : rowOf({ task: at.task, sub: entry.id }),
    );
    const boxes = rows.flatMap((row) => row?.getBoundingClientRect() ?? []);
    const from = list.findIndex((entry) => entry.id === (at.sub ?? at.task));
    if (from < 0 || !boxes[from]) return;
    // The middles of the other rows, stacked as they stand with this one lifted out: they do not
    // shift as it passes, so a row passed stays passed. Rows differ in height, so they are measured.
    const middles: number[] = [];
    let top = boxes[0]!.top;
    boxes.forEach((box, i) => {
      if (i === from) return;
      middles.push(top + box.height / 2);
      top += box.height;
    });
    const grabbed = e.clientY - boxes[from]!.top;
    const scroller = root.current!;
    const scrolled = scroller.scrollTop;
    let to = from;
    let cancelled = false;
    mark(at);
    setDrag({ at, to });
    const move = (ev: globalThis.PointerEvent) => {
      if (cancelled || ev.pointerId !== e.pointerId) return;
      // Where the row's top would be under the pointer: it passes a neighbour at that one's middle.
      const y = ev.clientY - grabbed + (scroller.scrollTop - scrolled);
      const now = middles.filter((middle) => middle < y).length;
      if (now === to) return;
      to = now;
      setDrag({ at, to });
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      // Esc puts the row back, and is not the Esc that puts the Todo away.
      ev.preventDefault();
      ev.stopPropagation();
      cancelled = true;
      setDrag(null);
    };
    const end = (ev: Event) => {
      if (ev instanceof globalThis.PointerEvent && ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', end, true);
      window.removeEventListener('pointercancel', end, true);
      window.removeEventListener('keydown', onKey, true);
      setDrag(null);
      // Only a release drops: a cancelled pointer puts the order back.
      if (ev.type === 'pointerup' && !cancelled && to !== from)
        change((todo) => moved(todo, at, to));
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    window.addEventListener('keydown', onKey, true);
  };
  /** The Open tasks as they show: mid-drag, with the dragged row where it would land. */
  const listed = drag ? openTasks(moved(todo, drag.at, drag.to)) : open;

  /** The Title last handed on: Enter then leaving the field would otherwise send the same one twice, the second under a path already gone. */
  const titled = useRef('');
  const commitTitle = (input: HTMLTextAreaElement) => {
    const typed = input.value.trim();
    if (!typed || typed === titleOf(path)) return void (input.value = titleOf(path));
    // By the opening too: the next New Todo starts at the same path, and may be given the same Title.
    const key = `${opening}\n${path}\n${typed}`;
    if (titled.current === key) return;
    titled.current = key;
    // The path it had already: the field, which only a new path fills again, shows its Title.
    if (onTitle(path, typed) !== path) return;
    input.value = titleOf(path);
    titled.current = '';
  };

  /** The entries of a Task's menu: each runs its Command, on the Task the opening made current. */
  const entriesOf = (task: Task): MenuEntry[] => {
    const entry = (label: string, command: string) => ({
      label,
      hotkey: shortcutOf(command),
      run: () => onCommand(command),
    });
    const deletes = entry('Delete Task', 'Delete Task');
    if (task.completed !== undefined) return [deletes];
    return [
      entry(task.due === undefined ? 'Add due date' : 'Change due date', 'Set Due date'),
      entry('Add subtask', 'Add Subtask'),
      entry('Add attachment', 'Add Attachment'),
      deletes,
    ];
  };
  /** The handle a row is dragged by, in the gutter beside its checkbox. */
  const handle = (at: Place, name: string, place: string) => (
    <Button
      type="button"
      className={cn(
        'absolute h-[1lh] w-5 cursor-grab text-graphite opacity-0',
        place,
        // No other row's shows as one is dragged over it; a row keeps its own while its menu is open.
        !drag &&
          'group-hover/row:opacity-100 group-has-aria-expanded/row:opacity-100 group-data-[state=open]/row:opacity-100',
        !drag && same(current, at) && 'opacity-100',
        drag && same(drag.at, at) && 'cursor-grabbing text-ink opacity-100',
      )}
      aria-label={`Move ${name}`}
      tabIndex={-1} // Move Task up and down serve the keyboard
      onPointerDown={(e) => startDrag(e, at)}
    >
      <GripVertical size={14} strokeWidth={2} aria-hidden />
    </Button>
  );
  const subtaskRow = (task: Task, subtask: Subtask) => {
    const at = { task: task.id, sub: subtask.id };
    const done = subtask.completed !== undefined;
    return (
      <RightClickMenu
        key={subtask.id}
        menu={rowMenu}
        onOpen={() => aim(at)}
        entries={() => [
          {
            label: 'Delete subtask',
            hotkey: shortcutOf('Delete Task'),
            run: () => onCommand('Delete Task'),
          },
        ]}
      >
        <div
          className={cn(SUBROW, drag && same(drag.at, at) && 'cursor-grabbing bg-highlight')}
          data-subtask={subtask.id}
          data-dragging={(drag && same(drag.at, at)) || undefined}
          onFocus={() => mark(at)}
        >
          {handle(at, subtask.title, 'top-[3px] left-7')}
          <span className={LEAD}>
            <Checkbox
              className={BOX}
              tick={false}
              checked={done}
              aria-label={`${done ? 'Reopen' : 'Complete'} ${subtask.title}`}
              onCheckedChange={() => complete(at)}
            />
          </span>
          <div className="min-w-0 flex-1">
            <Field
              field="subtask"
              className={done ? 'text-pencil line-through' : undefined}
              value={subtask.title}
              carried={
                carried?.sub === subtask.id && carried.text.trim() === subtask.title
                  ? carried.text
                  : undefined
              }
              keeperRef={keeperRef}
              required
              label="Subtask"
              onCommit={(text) => retitle(at, text)}
              onEnter={() => startSubtask(task.id, subtask.id)}
            />
          </div>
        </div>
      </RightClickMenu>
    );
  };
  /** The Subtasks of an Open task, the one being added among them. */
  const subtaskRows = (task: Task) => {
    const rows = (task.subtasks ?? []).map((subtask) => subtaskRow(task, subtask));
    if (adding?.task !== task.id) return rows;
    const after = task.subtasks?.findIndex((subtask) => subtask.id === adding.after) ?? -1;
    const at = { task: task.id, sub: DRAFT };
    return rows.toSpliced(
      after < 0 ? rows.length : after + 1,
      0,
      <div
        key={`draft ${adding.after ?? ''}`}
        className={SUBROW}
        data-subtask={DRAFT}
        onFocus={() => mark(at)}
      >
        {handle(at, 'the new subtask', 'top-[3px] left-7')}
        <span className={LEAD}>
          <Checkbox className={BOX} tick={false} checked={false} tabIndex={-1} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <DraftField textRef={typed} onRest={keepDraft} onEnd={endDraft} />
        </div>
      </div>,
    );
  };

  return (
    <>
      {/* On top of the Explorer, the Editor's centred column. A click on its empty space leaves no Task current. */}
      <div
        ref={root}
        className="task-list absolute inset-0 overflow-x-hidden overflow-y-auto bg-paper px-7 outline-none"
        tabIndex={-1}
        // The bench waits for `data-todo`: the Todo read and its Tasks drawn, as `data-note` is for the Editor.
        data-todo={shown || unwritten ? path : undefined}
        // The window's last saves leave the field being typed in, which keeps what it holds.
        data-fields
        onPointerDownCapture={() => {
          pressed.current = true;
        }}
        onPointerDown={(e) => {
          const pressed = e.target as HTMLElement;
          // A press in a picker, which floats outside the list, is still its Task's.
          if (e.currentTarget.contains(pressed) && !pressed.closest('[data-task]')) mark(null);
        }}
      >
        <div className="mx-auto max-w-(--editor-width) px-4 pt-6 pb-[40vh] font-note text-(length:--text-size) leading-[1.65]">
          <Textarea
            ref={title}
            key={path}
            // Over the font the field takes whole from around it.
            className="note-title mx-0 mt-0 mb-4 text-title! font-bold!"
            aria-label="Title"
            aria-multiline="false"
            data-own-undo
            defaultValue={titleOf(path)}
            readOnly={readOnly}
            onFocus={() => {
              mark(null);
              titled.current = ''; // back in the field, the same Title is meant again: the rename was undone, or failed
            }}
            onChange={(e) => typeName(e.currentTarget)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !unwritten) {
                // Esc takes back what was typed in a written Todo's Title, and the Todo stays.
                e.preventDefault();
                e.currentTarget.value = titleOf(path);
                return root.current!.focus();
              }
              if (e.key === 'Escape') commitTitle(e.currentTarget); // and Esc puts the Todo away
              if (e.key !== 'Enter') return;
              e.preventDefault();
              commitTitle(e.currentTarget);
              if (can) adder.current?.focus();
              else root.current!.focus();
            }}
            onBlur={(e) => commitTitle(e.currentTarget)}
          />
          {/* A new Todo gets its file once something is typed, so tags wait until then. */}
          {!unwritten && shown && fault !== 'unreadable' && (
            // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- only hears its field take the focus
            <div onFocus={() => mark(null)} data-own-undo>
              <TagRow
                key={path}
                tags={todo.tags}
                readOnly={!can}
                onAdd={(tag) => change((todo) => setTags(todo, [...todo.tags, tag]))}
                onRemove={(tag) =>
                  change((todo) =>
                    setTags(
                      todo,
                      todo.tags.filter((t) => t !== tag),
                    ),
                  )
                }
                onDone={() => adder.current?.focus()}
              />
            </div>
          )}
          {fault === 'unreadable' ? (
            <p className="text-small text-pencil">This Todo can’t be read</p>
          ) : (
            <>
              {can && (
                <div className={cn(BLOCK, ROW)}>
                  <span className={LEAD}>
                    <Plus size={16} strokeWidth={1.5} className="text-graphite" aria-hidden />
                  </span>
                  <Input
                    ref={adder}
                    className="h-auto w-auto flex-1 rounded-none border-0 bg-transparent p-0"
                    aria-label="Add a task"
                    placeholder="Add a task"
                    data-stop
                    data-own-undo
                    onFocus={() => mark(null)}
                    onKeyDown={(e) => {
                      const field = e.currentTarget;
                      if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
                      if (e.key === 'Escape' && field.value) {
                        // Esc first takes back what was typed; the next one puts the Todo away.
                        e.preventDefault();
                        field.value = '';
                      }
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      // At the top of the Open tasks, the row ready for the next.
                      if (change((todo) => addTask(todo, field.value, new Date(), taskId(todo))))
                        field.value = '';
                    }}
                  />
                </div>
              )}
              {/* Another Todo's rows are new ones: what is typed in a field is saved to the Todo it is in. */}
              <div key={opening}>
                {listed.map((task) => {
                  const at = { task: task.id };
                  if (!can)
                    return (
                      <TaskWords
                        key={task.id}
                        task={task}
                        now={now}
                        findFile={findFile}
                        menu={rowMenu}
                      />
                    );
                  const lit = same(current, at) || picking === task.id;
                  const dragged = drag !== null && same(drag.at, at);
                  return (
                    <div
                      key={task.id}
                      className={cn('group/task', BLOCK, dragged && 'cursor-grabbing bg-highlight')}
                      data-task={task.id}
                      data-open-task=""
                      data-dragging={dragged || undefined}
                    >
                      <RightClickMenu
                        menu={rowMenu}
                        entries={() => entriesOf(task)}
                        onOpen={() => aim(at)}
                      >
                        <div
                          className={ROW}
                          data-row
                          onFocus={(e) => {
                            // React hands on the focus of an open menu, which leaves the row as it is.
                            if (e.target.closest('[role="menu"]')) return;
                            const chip = e.target.closest<HTMLElement>('[data-attachment]');
                            mark({ ...at, attachment: chip?.dataset.attachment });
                          }}
                        >
                          {handle(at, task.title, 'top-1.5 left-0.5')}
                          <span className={LEAD}>
                            <Checkbox
                              className={BOX}
                              tick={false}
                              checked={false}
                              aria-label={`Complete ${task.title}`}
                              onCheckedChange={() => complete(at)}
                            />
                          </span>
                          <div className="min-w-0 flex-1">
                            <Field
                              field="title"
                              value={task.title}
                              keeperRef={keeperRef}
                              required
                              label="Task title"
                              onCommit={(text) => retitle(at, text)}
                            />
                            {(task.details !== undefined || lit) && (
                              // The size is the wrapper's: the field takes its font whole from around it.
                              <div className="text-small leading-normal text-pencil">
                                <Field
                                  field="details"
                                  value={task.details ?? ''}
                                  keeperRef={keeperRef}
                                  label="Details"
                                  placeholder="Details"
                                  onCommit={(text) =>
                                    change((todo) => setDetails(todo, task.id, text))
                                  }
                                />
                              </div>
                            )}
                            {(task.due !== undefined || lit) && (
                              <DueRow
                                due={task.due}
                                repeat={task.repeat}
                                now={now}
                                onChange={(next) => change((todo) => schedule(todo, task.id, next))}
                                open={picking === task.id}
                                onOpenChange={(open) => setPicking(open ? task.id : null)}
                              />
                            )}
                            {task.attachments && (
                              <AttachmentChips
                                names={task.attachments}
                                findFile={findFile}
                                removal={{
                                  aim: (name) => aim({ ...at, attachment: name }),
                                  hotkey: shortcutOf('Remove Attachment'),
                                  run: () => onCommand('Remove Attachment'),
                                }}
                                menu={rowMenu}
                              />
                            )}
                          </div>
                          <DotsMenu
                            menu={rowMenu}
                            entries={() => entriesOf(task)}
                            onOpen={() => aim(at)}
                            label={`More for ${task.title}`}
                            // Its room is kept while it is out of sight, so the title never wraps anew.
                            className={cn(
                              'text-graphite opacity-0 hover:bg-code-paper hover:text-ink aria-expanded:bg-code-paper aria-expanded:text-ink aria-expanded:opacity-100',
                              !drag &&
                                'group-hover/row:opacity-100 group-data-[state=open]/row:opacity-100',
                              // The cursor in one of its Subtasks is in the Task too.
                              (lit || current?.task === task.id) && 'opacity-100',
                            )}
                          />
                        </div>
                      </RightClickMenu>
                      {subtaskRows(task)}
                    </div>
                  );
                })}
              </div>
              {completed.length > 0 && (
                <Collapsible open={unfolded} onOpenChange={setUnfolded}>
                  <CollapsibleTrigger asChild>
                    <Button
                      type="button"
                      className={cn(FOLD, 'w-[calc(100%+2.25rem)] justify-start')}
                    >
                      <FoldWords unfolded={unfolded} count={completed.length} />
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div>
                      {completed.map((task) => (
                        <RightClickMenu
                          key={task.id}
                          menu={rowMenu}
                          disabled={!can}
                          entries={() => entriesOf(task)}
                          onOpen={() => aim({ task: task.id })}
                        >
                          <TaskWords
                            task={task}
                            now={now}
                            findFile={findFile}
                            menu={rowMenu}
                            onFocus={() => mark({ task: task.id })}
                            onReopen={can ? () => reopen(task.id) : undefined}
                          />
                        </RightClickMenu>
                      ))}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              )}
              {fault === 'locked' && (
                <p className="mt-12 mb-0 text-center text-label text-error-ink">
                  This Todo can’t be changed here
                </p>
              )}
            </>
          )}
        </div>
      </div>
      {!unwritten && shown && fault !== 'unreadable' && (
        <Toolbar
          todo
          read={false}
          bookmarked={todo.bookmark}
          onCommand={onCommand}
          shortcutOf={shortcutOf}
        />
      )}
    </>
  );
}

/**
 * The Peek of a Todo (spec section 27): Search's selected result as its Task list, read-only, the
 * Completed tasks listed too, since a match may be in one. It takes no clicks or keys.
 */
export function TaskPeek({
  path,
  modified,
  findFile,
}: {
  path: string;
  modified: number | undefined;
  findFile: FindFile;
}) {
  const [read, setRead] = useState<{ path: string; todo: Todo; fault: string | null } | null>(null);
  useEffect(() => {
    let current = true;
    window.neuron.readTodo(path).then(
      (text) => {
        const { todo, fault } = readTodo(text);
        if (current) setRead({ path, todo: todo ?? EMPTY_TODO, fault: fault ?? null });
      },
      () => {}, // unreadable: the Peek stays blank, and Enter reports it as usual
    );
    return () => {
      current = false;
    };
  }, [path, modified]);
  // Blank until the Todo selected now is read, never the one before it.
  const shown = read?.path === path ? read : null;
  // The chips are worded from the moment the Peek first showed: it is looked at, not lived in.
  const [now] = useState(() => new Date());
  const completed = shown ? completedTasks(shown.todo) : [];
  const rows = (tasks: readonly Task[]) =>
    tasks.map((task) => <TaskWords key={task.id} task={task} now={now} findFile={findFile} />);
  return (
    <div className="pointer-events-none mx-auto max-w-(--editor-width) px-4 pt-6 pb-[40vh] font-note text-(length:--text-size) leading-[1.65]">
      <div className="mb-4 text-title font-bold">{titleOf(path)}</div>
      {shown?.fault === 'unreadable' ? (
        <p className="text-small text-pencil">This Todo can’t be read</p>
      ) : (
        shown && (
          <>
            {shown.todo.tags.length > 0 && (
              <div className="-mt-2.5 mb-6 flex flex-wrap items-baseline gap-2.5 text-small text-pencil">
                {shown.todo.tags.map((tag) => (
                  <span key={tag}>#{tag}</span>
                ))}
              </div>
            )}
            {rows(openTasks(shown.todo))}
            {completed.length > 0 && (
              <>
                <div className={FOLD}>
                  <FoldWords unfolded count={completed.length} />
                </div>
                {rows(completed)}
              </>
            )}
          </>
        )
      )}
    </div>
  );
}

/** The Completed section's row: its chevron, its name and how many Tasks it holds. */
function FoldWords({ unfolded, count }: { unfolded: boolean; count: number }) {
  return (
    <>
      {unfolded ? <ChevronDown {...CHEVRON} /> : <ChevronRight {...CHEVRON} />}
      <span className="font-ui text-small text-pencil">Completed</span>
      <span className="font-ui text-small text-graphite tabular-nums">{count}</span>
    </>
  );
}

/**
 * A Task that cannot be edited, as words: a Completed task's title is struck through in muted text,
 * and only its checkbox works, with `onReopen`. Without `menu` nothing in it takes keys, as in the Peek.
 */
function TaskWords({
  task,
  now,
  findFile,
  menu,
  onReopen,
  ...props
}: {
  task: Task;
  now: Date;
  findFile: FindFile;
  menu?: MenuState;
  onReopen?: () => void;
} & Omit<ComponentProps<'div'>, 'children' | 'className'>) {
  const completed = task.completed !== undefined;
  const words = 'min-w-0 flex-1 break-words whitespace-pre-wrap';
  return (
    <div
      {...props}
      className={BLOCK}
      data-task={task.id}
      data-open-task={completed ? undefined : ''}
    >
      <div className={ROW} data-row>
        <span className={LEAD}>
          <Checkbox
            className={BOX}
            tick={false}
            checked={completed}
            disabled={!onReopen}
            aria-label={onReopen ? `Reopen ${task.title}` : task.title}
            onCheckedChange={onReopen}
          />
        </span>
        <div className={words}>
          <div className={cn(completed && 'text-pencil line-through')}>{task.title}</div>
          {task.details !== undefined && (
            <div className="text-small leading-normal text-pencil">{task.details}</div>
          )}
          {task.due !== undefined && (
            <DueChip
              due={task.due}
              repeat={task.repeat}
              now={now}
              overdue={!completed && isOverdue(task.due, now)}
            />
          )}
          {task.attachments && (
            <AttachmentChips names={task.attachments} findFile={findFile} menu={menu} />
          )}
        </div>
      </div>
      {task.subtasks?.map(({ id, title, completed: done }) => (
        <div key={id} className={SUBROW} data-subtask={id}>
          <span className={LEAD}>
            <Checkbox
              className={BOX}
              tick={false}
              checked={done !== undefined}
              disabled
              aria-label={title}
            />
          </span>
          <div
            className={cn(
              words,
              (completed || done !== undefined) && 'text-pencil',
              done !== undefined && 'line-through',
            )}
          >
            {title}
          </div>
        </div>
      ))}
    </div>
  );
}
