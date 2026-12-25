import { ChevronDown, ChevronRight, GripVertical, Plus } from 'lucide-react';
import {
  formatForAria,
  useFormatForDisplay,
  type RegisterableHotkeyChord,
} from '@tanstack/react-hotkeys';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  BLANK_TODO,
  addTask,
  completedTasks,
  completeTask,
  deleteTask,
  moveTask,
  openTasks,
  readTodo,
  reopenTask,
  retitleTask,
  schedule,
  setDetails,
  setTags,
  taskIn,
  type Task,
  type Todo,
} from '../shared/todo';
import { isOverdue, nextTurn } from '../shared/due';
import { titleOf } from '../shared/notebook';
import type { autosave } from './autosave';
import type { OpenTaskList } from './commands';
import { menuKey, typeName } from './explorer';
import { DueChip, DueRow } from './DuePicker';
import { TagRow } from './TagRow';
import { fileOf, taskId, type OpenTodos } from './todos';
import { Toolbar } from './Toolbar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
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
  /** A Title typed, on Enter or leaving the Title: it names a new Todo and renames a written one. */
  onTitle: (path: string, title: string) => void;
  /** This Task list while it shows, for the Task Commands. */
  listRef: RefObject<OpenTaskList | null>;
  /** Runs the Command `name`. */
  onCommand: (name: string) => void;
  /** The Shortcut of the Command `name`, when it has one that works. */
  shortcutOf: (name: string) => RegisterableHotkeyChord | undefined;
  /** Whether ⌘ is held, when a Task's Row menu shows its Shortcut, and word of that menu opening and closing. */
  menu: { held: boolean; onOpenChange: (open: boolean) => void };
};

const EMPTY: Todo = { tags: [], bookmark: false, tasks: [] };
/** A row of the list: its box reaches past the column into the gutter, where the handle sits. */
const ROW = 'group/task relative -mr-2 -ml-7 flex items-start gap-2.5 rounded-row py-1.5 pr-2 pl-7';
/** Holds a 16px box or icon at the middle of the first line of the text beside it. */
const LEAD = 'flex h-[1lh] shrink-0 items-center';
const BOX = 'size-4';
/** The Completed section's row: 30px, its words at 13px, which a button would take from around it. */
const FOLD = cn(ROW, 'mt-4 h-[30px] items-center py-0');
const CHEVRON = {
  size: 14,
  strokeWidth: 2,
  'aria-hidden': true,
  className: 'mx-px text-pencil',
} as const;

type FieldProps = {
  /** As the Todo has it. */
  value: string;
  /** What was typed, once the field is left or Enter ends the edit; never the value it had. */
  onCommit: (text: string) => void;
  /** Details: Enter starts a new line. A Task title is one line, and Enter ends the edit. */
  lines?: boolean;
  /** An emptied field is kept as typed while the window is away, where leaving it is no decision. */
  required?: boolean;
  label: string;
  placeholder?: string;
  className?: string;
};

/**
 * A Task title or its Details, edited in place. What is typed is the field's own until the edit
 * ends or the typing rests for a second, so Command+Z in it takes back typing as in any field; the
 * Todo's undo takes over once nothing typed is left. It follows the Todo, but never under the
 * person typing in it.
 */
function Field({ value, onCommit, lines, required, label, placeholder, className }: FieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const latest = useRef({ draft, value, onCommit });
  useEffect(() => {
    latest.current = { draft, value, onCommit };
  });
  const idle = useRef<number | undefined>(undefined);
  const commit = () => {
    window.clearTimeout(idle.current);
    const { draft, value, onCommit } = latest.current;
    if (draft === null) return;
    latest.current.draft = null;
    setDraft(null);
    if (draft !== value) onCommit(draft);
  };
  // A Tab switched or the Todo put away mid-edit: what was typed is kept as if the field were left.
  useEffect(() => () => commit(), []); // oxlint-disable-line react-hooks/exhaustive-deps -- reads the latest through a ref
  const dirty = draft !== null && draft !== value;
  return (
    <Textarea
      className={className}
      aria-label={label}
      aria-multiline={!!lines}
      placeholder={placeholder}
      data-field={lines ? 'details' : 'title'}
      data-stop
      // Command+Z here is the field's own while it holds typing.
      data-dirty={dirty || undefined}
      value={draft ?? value}
      onChange={(e) => {
        const typed = lines ? e.currentTarget.value : e.currentTarget.value.replace(/\r?\n/g, ' ');
        latest.current.draft = typed;
        setDraft(typed);
        // Saved a second after the last key, as typing in a Note is (spec section 16), so a change
        // from outside meets it as unsaved. A title emptied or ending in a space is mid-word: it waits.
        window.clearTimeout(idle.current);
        idle.current = window.setTimeout(() => {
          const { draft } = latest.current;
          if (draft !== null && (lines || (draft !== '' && draft === draft.trim()))) commit();
        }, 1000);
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
        e.currentTarget.blur();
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
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const adder = useRef<HTMLInputElement>(null);
  const format = useFormatForDisplay();
  const shown = useSyncExternalStore(
    useCallback((listener: () => void) => todos.subscribe(path, listener), [todos, path]),
    () => todos.get(path),
  );
  const todo = shown?.todo ?? EMPTY;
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
    const timer = setTimeout(
      tick,
      nextTurn(dues ? dues.split(' ') : [], now).getTime() - Date.now(),
    );
    window.addEventListener('focus', tick);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', tick);
    };
  }, [dues, now]);

  /** The current Task: the one last focused, which the Task Commands act on and whose row shows its empty lines. */
  const [current, setCurrent] = useState<string | null>(null);
  const currentRef = useRef<string | null>(null);
  const mark = (id: string | null) => {
    currentRef.current = id;
    setCurrent(id);
  };
  /** The Completed section, folded each time a Todo is opened. */
  const [unfolded, setUnfolded] = useState<string | null>(null);
  const [folded, setFolded] = useState(path);
  if (folded !== path) {
    // Another Todo's Tab was shown in this Pane: back on this one, it is folded again.
    setFolded(path);
    setUnfolded(null);
  }
  /** The Task whose row takes the focus once the list shows its change; null for "Add a task". */
  const wanted = useRef<{ id: string | null } | null>(null);
  const rowOf = (id: string) =>
    root.current?.querySelector<HTMLElement>(`[data-task="${CSS.escape(id)}"]`) ?? null;
  /** The Task whose menu is open. */
  const menuOf = useRef<string | null>(null);
  const onMenuOpenChange = menu.onOpenChange;
  // A Task deleted from its own menu, or gone in a reload, takes the menu with it before it can
  // say it closed; said here instead, or the window would wait on that menu for good.
  useEffect(() => {
    if (menuOf.current === null || rowOf(menuOf.current)) return;
    menuOf.current = null;
    onMenuOpenChange(false);
  });
  useEffect(
    () => () => void (menuOf.current !== null && onMenuOpenChange(false)),
    [onMenuOpenChange],
  );
  /** Puts the cursor at the end of the Task's title, or on a Completed task's checkbox. */
  const focusTask = (id: string | null) => {
    const row = id === null ? null : rowOf(id);
    if (!row) return adder.current?.focus();
    const field = row.querySelector<HTMLTextAreaElement>('textarea[data-field="title"]');
    if (!field) return row.querySelector<HTMLElement>('[role="checkbox"]')?.focus();
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  };
  useLayoutEffect(() => {
    const want = wanted.current;
    if (!want) return;
    wanted.current = null;
    // A row that kept the focus through the change keeps its cursor too.
    if (want.id !== null && rowOf(want.id)?.contains(document.activeElement)) return;
    focusTask(want.id);
  });

  const change = (edit: (todo: Todo) => Todo) => todos.change(path, edit);
  /** The Task that takes the focus when `id` leaves `list`: the next one, else the one before. */
  const neighbour = (list: readonly Task[], id: string) => {
    const at = list.findIndex((task) => task.id === id);
    return (list[at + 1] ?? list[at - 1])?.id ?? null;
  };
  const complete = (id: string) => {
    const next = neighbour(open, id);
    if (!change((todo) => completeTask(todo, id, new Date(), taskId(todo)))) return;
    // A repeating Task stays, due again; any other leaves the Open tasks.
    const stays = taskIn(todos.get(path)!.todo, id)?.completed === undefined;
    wanted.current = { id: stays ? id : next };
    mark(stays ? id : next);
  };
  const reopen = (id: string) => {
    if (!change((todo) => reopenTask(todo, id))) return;
    wanted.current = { id };
    mark(id);
  };
  const remove = (id: string) => {
    const task = taskIn(todo, id);
    if (!task) return;
    const next = neighbour(task.completed === undefined ? open : completed, id);
    if (!change((todo) => deleteTask(todo, id))) return;
    wanted.current = { id: next };
    mark(next);
  };
  const move = (id: string, by: -1 | 1) => {
    const at = open.findIndex((task) => task.id === id);
    if (at < 0 || !change((todo) => moveTask(todo, id, at + by))) return;
    wanted.current = { id };
  };
  const retitle = (id: string, text: string) => {
    // Emptied, the Task goes; left by a click elsewhere, the focus is already where the click put it.
    if (!text.trim() && currentRef.current === id) mark(null);
    change((todo) => retitleTask(todo, id, text));
  };

  // The Task Commands, run from the palette or by their Shortcuts, act on the current Task.
  const actions = useRef({ complete, remove, move });
  useEffect(() => {
    actions.current = { complete, remove, move };
  });
  useEffect(() => {
    const list: OpenTaskList = {
      task: () => {
        const task =
          currentRef.current === null
            ? undefined
            : taskIn(todos.get(path)?.todo ?? EMPTY, currentRef.current);
        return task ? { id: task.id, open: task.completed === undefined } : null;
      },
      readOnly: !can,
      complete: () => currentRef.current !== null && actions.current.complete(currentRef.current),
      remove: () => currentRef.current !== null && actions.current.remove(currentRef.current),
      move: (by) => currentRef.current !== null && actions.current.move(currentRef.current, by),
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
        if (e.shiftKey) todos.redo(path);
        else todos.undo(path);
        return;
      }
      if (mod && !e.shiftKey && e.key === 'Enter') {
        const id = currentRef.current;
        if (!can || id === null || taskIn(todo, id)?.completed !== undefined) return;
        e.preventDefault();
        // What is being typed in the Task is kept first.
        if (inside && target.dataset.field) target.blur();
        return complete(id);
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
          currentRef.current === null
            ? null
            : rowOf(currentRef.current)?.querySelector<HTMLElement>('[data-stop]');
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

  /** A handle pressed: the Task and the place among the Open tasks it would drop at, until its release. */
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);
  const dragTask = (e: PointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no text is selected on the way
    const rows = [...root.current!.querySelectorAll<HTMLElement>('[data-open-task]')];
    const boxes = rows.map((row) => row.getBoundingClientRect());
    const from = open.findIndex((task) => task.id === id);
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
    mark(id);
    setDrag({ id, to });
    const move = (ev: globalThis.PointerEvent) => {
      if (cancelled || ev.pointerId !== e.pointerId) return;
      // Where the row's top would be under the pointer: it passes a neighbour at that one's middle.
      const y = ev.clientY - grabbed + (scroller.scrollTop - scrolled);
      const now = middles.filter((middle) => middle < y).length;
      if (now === to) return;
      to = now;
      setDrag({ id, to });
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      // Esc puts the Task back, and is not the Esc that puts the Todo away.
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
        change((todo) => moveTask(todo, id, to));
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    window.addEventListener('keydown', onKey, true);
  };
  /** The Open tasks as they show: mid-drag, with the dragged one where it would land. */
  const listed = drag ? openTasks(moveTask(todo, drag.id, drag.to)) : open;

  /** The Title last handed on: Enter then leaving the field would otherwise send the same one twice, the second under a path already gone. */
  const titled = useRef('');
  const commitTitle = (input: HTMLTextAreaElement) => {
    const typed = input.value.trim();
    if (!typed || typed === titleOf(path)) return void (input.value = titleOf(path));
    if (titled.current === `${path}\n${typed}`) return;
    titled.current = `${path}\n${typed}`;
    onTitle(path, typed);
  };

  /** A Task's row: its checkbox, then its title, its Details and whatever `under` puts below them. */
  const row = (task: Task, box: ReactNode, body: ReactNode, more?: string) => (
    <ContextMenu
      key={task.id}
      onOpenChange={(open) => {
        menuOf.current = open ? task.id : null;
        menu.onOpenChange(open);
      }}
    >
      <ContextMenuTrigger asChild disabled={!can}>
        <div
          className={cn(ROW, more)}
          data-task={task.id}
          data-open-task={task.completed === undefined ? '' : undefined}
          data-dragging={drag?.id === task.id || undefined}
          onFocus={() => mark(task.id)}
          onContextMenu={() => mark(task.id)}
        >
          {box}
          <div className="min-w-0 flex-1">{body}</div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        // As the Row menu of a list does: the entry's Shortcut picks it, and no other key with a
        // modifier reaches what is under the menu.
        onKeyDownCapture={(e) => {
          const hit = menuKey(e.nativeEvent, [{ hotkey: shortcutOf('Delete Task') }]);
          if (hit === undefined) return;
          e.stopPropagation();
          if (!hit) return;
          e.preventDefault();
          e.currentTarget.querySelector<HTMLElement>('[role=menuitem]')?.click();
        }}
      >
        <ContextMenuItem
          aria-keyshortcuts={formatForAria(shortcutOf('Delete Task'), { platform: 'mac' })}
          onSelect={() => remove(task.id)}
        >
          <span className="truncate">Delete Task</span>
          {shortcutOf('Delete Task') && (
            <Kbd aria-hidden className={cn('ml-auto self-center', !menu.held && 'invisible')}>
              {format(shortcutOf('Delete Task')!, { separatorToken: '' }) as string}
            </Kbd>
          )}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );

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
            onFocus={() => mark(null)}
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
                <div className={ROW}>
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
              <div>
                {listed.map((task) => {
                  const lit = can && current === task.id;
                  return row(
                    task,
                    <>
                      {can && (
                        <Button
                          type="button"
                          className={cn(
                            'absolute top-1.5 left-0.5 h-[1lh] w-5 cursor-grab text-graphite opacity-0 group-hover/task:opacity-100',
                            (lit || drag?.id === task.id) && 'opacity-100',
                            drag?.id === task.id && 'cursor-grabbing text-ink',
                          )}
                          aria-label={`Move ${task.title}`}
                          tabIndex={-1} // Move Task up and down serve the keyboard
                          onPointerDown={(e) => dragTask(e, task.id)}
                        >
                          <GripVertical size={14} strokeWidth={2} aria-hidden />
                        </Button>
                      )}
                      <span className={LEAD}>
                        <Checkbox
                          className={BOX}
                          tick={false}
                          checked={false}
                          disabled={!can}
                          aria-label={`Complete ${task.title}`}
                          onCheckedChange={() => complete(task.id)}
                        />
                      </span>
                    </>,
                    can ? (
                      <>
                        <Field
                          value={task.title}
                          required
                          label="Task title"
                          onCommit={(text) => retitle(task.id, text)}
                        />
                        {(task.details !== undefined || lit) && (
                          // The size is the wrapper's: the field takes its font whole from around it.
                          <div className="text-small leading-normal text-pencil">
                            <Field
                              value={task.details ?? ''}
                              lines
                              label="Details"
                              placeholder="Details"
                              onCommit={(text) => change((todo) => setDetails(todo, task.id, text))}
                            />
                          </div>
                        )}
                        {(task.due !== undefined || lit) && (
                          <DueRow
                            due={task.due}
                            repeat={task.repeat}
                            now={now}
                            onChange={(next) => change((todo) => schedule(todo, task.id, next))}
                          />
                        )}
                      </>
                    ) : (
                      <Words task={task} now={now} />
                    ),
                    cn(drag?.id === task.id && 'cursor-grabbing bg-highlight'),
                  );
                })}
              </div>
              {completed.length > 0 && (
                <Collapsible
                  open={unfolded === path}
                  onOpenChange={(open) => setUnfolded(open ? path : null)}
                >
                  <CollapsibleTrigger asChild>
                    <Button
                      type="button"
                      className={cn(FOLD, 'w-[calc(100%+2.25rem)] justify-start')}
                    >
                      <FoldWords unfolded={unfolded === path} count={completed.length} />
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div>
                      {completed.map((task) =>
                        row(
                          task,
                          <span className={LEAD}>
                            <Checkbox
                              className={BOX}
                              tick={false}
                              checked
                              disabled={!can}
                              aria-label={`Reopen ${task.title}`}
                              onCheckedChange={() => reopen(task.id)}
                            />
                          </span>,
                          <Words task={task} now={now} />,
                        ),
                      )}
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
export function TaskPeek({ path, modified }: { path: string; modified: number | undefined }) {
  const [read, setRead] = useState<{ path: string; todo: Todo; fault: string | null } | null>(null);
  useEffect(() => {
    let current = true;
    window.neuron.readTodo(path).then(
      (text) => {
        const { todo, fault } = readTodo(text);
        if (current) setRead({ path, todo: todo ?? EMPTY, fault: fault ?? null });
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
    tasks.map((task) => (
      <div key={task.id} className={ROW}>
        <span className={LEAD}>
          <Checkbox
            className={BOX}
            tick={false}
            checked={task.completed !== undefined}
            disabled
            tabIndex={-1}
            aria-label={task.title}
          />
        </span>
        <div className="min-w-0 flex-1">
          <Words task={task} now={now} />
        </div>
      </div>
    ));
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

/** A Task that cannot be edited, as words: a Completed task's title is struck through in muted text. */
function Words({ task, now }: { task: Task; now: Date }) {
  return (
    <>
      <div
        className={cn(
          'break-words whitespace-pre-wrap',
          task.completed !== undefined && 'text-pencil line-through',
        )}
      >
        {task.title}
      </div>
      {task.details !== undefined && (
        <div className="text-small leading-normal break-words whitespace-pre-wrap text-pencil">
          {task.details}
        </div>
      )}
      {task.due !== undefined && (
        <DueChip
          due={task.due}
          repeat={task.repeat}
          now={now}
          overdue={task.completed === undefined && isOverdue(task.due, now)}
        />
      )}
    </>
  );
}
