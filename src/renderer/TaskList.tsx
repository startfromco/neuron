import { GripVertical, Plus } from 'lucide-react';
import type { RegisterableHotkeyChord } from '@tanstack/react-hotkeys';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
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
import { titleOf } from '../shared/notebook';
import { AttachmentChips, type FindFile } from './AttachmentChips';
import type { autosave } from './autosave';
import type { OpenTaskList } from './commands';
import { typeName } from './explorer';
import { DueRow } from './DuePicker';
import { followDrag } from './rowDrag';
import type { MenuEntry, MenuState } from './RowMenu';
import { TagRow } from './TagRow';
import { DraftField, Field, type Keeper } from './TaskField';
import { DotsMenu, RightClickMenu } from './TaskMenu';
import { FoldWords, TaskWords } from './TaskPeek';
import { BLOCK, BOX, FOLD, LEAD, ROW, SUBROW } from './taskRow';
import { loadTodo } from './todoFiles';
import { subtaskId, taskId, type OpenTodos } from './todos';
import { Toolbar } from './Toolbar';
import { useNow } from './useNow';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

/** A Task by the path of its Todo and its id. */
export type Aimed = { path: string; task: string };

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
  /** The Task of a Todo a row of the Right sidebar asked for; it takes the focus once it shows here. */
  aimed?: Aimed | null;
  /** The aimed Task was given the focus, or is not here. */
  onAimed: () => void;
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

/**
 * A Task, or a Subtask of it; `DRAFT` is the one being added, which has no id yet. `attachment` when
 * it is one of the Task's chips that has the focus.
 */
type Place = { task: string; sub?: string; attachment?: string };
const DRAFT = '';
const same = (a: Place | null, b: Place) => a?.task === b.task && a.sub === b.sub;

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
  aimed = null,
  onAimed,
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
  /** Whether anything here can change (not archived, trashed or locked). */
  const can = !readOnly && shown !== undefined && fault === null;
  /** Read mode (spec section 27): existing Todos open in it, New Todos in Edit mode; read-only Todos stay in it. */
  const read = readOnly || fault !== null || (shown ? shown.read : !unwritten);
  /** Whether the Task list is in Edit mode and can change. */
  const editing = can && !read;
  const open = openTasks(todo);
  const completed = completedTasks(todo);

  // The file is read once for as long as the Todo stays open; after that the Open todos hold it.
  useEffect(() => {
    if (todos.get(path)) return;
    if (unwritten) return todos.loaded(path, BLANK_TODO, false);
    let current = true;
    loadTodo({ todos, saver, read: window.neuron.readTodo }, path, () => current).catch(
      () => current && onUnreadable(path),
    );
    return () => {
      current = false;
    };
  }, [path, unwritten, todos, saver, onUnreadable]);
  // Switching Tab, Esc, closing the Tab: saved at once.
  useEffect(() => () => void saver.save(), [saver]);

  // The chips change by themselves as time passes.
  const now = useNow(open.flatMap((task) => task.due ?? []));

  // A file put in the Notebook or taken out of it in Finder is noticed as the Todo opens and as the
  // window comes back to the front: main watches Notes, Drawings and Todos, not every other file.
  // So is one a Task names that is not among them, as when another Mac attached it. One attached
  // here is among them already, and nothing is read for it.
  const attached = todo.tasks.flatMap((task) => task.attachments ?? []);
  const missing = attached.filter((name) => findFile(name) === null).join('/');
  const sought = useRef(new Set<string>()); // the missing ones a read has looked for
  const opening = shown?.opening;
  const refreshFiles = useEffectEvent(() => {
    if (!attached.length) return;
    sought.current = new Set(missing.split('/'));
    void readFiles();
  });
  useEffect(() => refreshFiles(), [opening, path]); // a Folder renamed may hold the files as well
  useEffect(() => {
    if (missing && missing.split('/').some((name) => !sought.current.has(name))) refreshFiles();
  }, [missing]);
  useEffect(() => {
    const onFocus = () => refreshFiles();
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
  const keeperRef = useRef<Keeper | null>(null);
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
  const [wasEditing, setWasEditing] = useState(editing);
  if (wasEditing !== editing) {
    setWasEditing(editing);
    if (!editing) {
      setPicking(null);
      setAdding(null);
      setCurrent(null);
    }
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
  /** Puts the cursor at `cursor` in the row's title, or at its end, or on a checkbox, or on "Add a task". */
  const focusRow = (at: Place | null, cursor?: [number, number]) => {
    const row = at && rowOf(at);
    if (!row)
      return adder.current ? adder.current.focus() : root.current?.focus({ preventScroll: true });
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
  /** What "Add a task" holds. */
  const untaken = useRef('');
  /** Makes it a Task of the Todo of `forOpening`, wherever that is by now. */
  const takeFor = useCallback(
    (forOpening: number | undefined) => {
      const text = untaken.current;
      untaken.current = '';
      if (adder.current) adder.current.value = '';
      if (!text.trim() || forOpening === undefined) return;
      const at = todos.pathOf(forOpening);
      if (at !== undefined)
        todos.change(at, (todo) => addTask(todo, text, new Date(), taskId(todo)));
    },
    [todos],
  );
  const take = useCallback(() => {
    if (can) takeFor(opening);
    else {
      untaken.current = '';
      if (adder.current) adder.current.value = '';
    }
  }, [can, opening, takeFor]);
  // Leaving Edit mode, from this Pane or the other, or the Todo itself keeps it, as a field left does.
  const prev = useRef({ opening, editing, can });
  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = { opening, editing, can };
    if (!before.editing) return;
    if (before.opening !== opening) {
      if (before.can) takeFor(before.opening);
    } else if (!editing) {
      if (can) takeFor(opening);
      else {
        untaken.current = '';
        if (adder.current) adder.current.value = '';
      }
    }
  }, [opening, editing, can, takeFor]);
  useLayoutEffect(
    () => () => {
      if (prev.current.editing && prev.current.can) takeFor(prev.current.opening);
    },
    [takeFor],
  );
  /** Undo and redo; the cursor goes to the Task when they take the Subtask it was in. */
  const goBack = (by: 'undo' | 'redo') => {
    if (!can) return;
    todos[by](path);
    const at = currentRef.current;
    if (!at?.sub || present()) return;
    if (taskIn(todos.get(path)?.todo ?? EMPTY_TODO, at.task)?.completed === undefined)
      go({ task: at.task });
  };

  /** Switches between Read mode and Edit mode, flushing any in-progress edits on the way to Read mode. */
  const toggleRead = () => {
    if (!can || unwritten) return;
    if (!read) {
      if (
        picking !== null &&
        document.activeElement instanceof HTMLElement &&
        !root.current?.contains(document.activeElement)
      )
        document.activeElement.blur();
      setPicking(null);
      if (adding) {
        endDraft('gone');
        setAdding(null);
      }
      keeperRef.current?.('commit');
      if (title.current) commitTitle(title.current);
      setDrag(null);
      currentRef.current = null;
      setCurrent(null);
      const at = opening === undefined ? path : (todos.pathOf(opening) ?? path);
      todos.setRead(at, true);
      root.current?.focus({ preventScroll: true });
      return;
    }
    todos.setRead(path, false);
    want(present());
  };

  // The Task Commands, run from the palette or by their Shortcuts, act on the current Task.
  const actions = {
    present,
    toggleRead,
    keep: () => (adding ? keepDraft() : keeperRef.current?.()),
    take,
    letGo: (gone?: boolean) => {
      if (gone) untaken.current = '';
      keepDraft();
      keeperRef.current?.('letGo');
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
  useLayoutEffect(() => {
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
      read,
      unwritten,
      toggleRead: () => latest.current.toggleRead(),
      keep: () => latest.current.keep(),
      take: () => latest.current.take(),
      letGo: (gone) => latest.current.letGo(gone),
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
  }, [listRef, todos, path, can, read, unwritten]);

  // Switch Pane or a click brings the focus here; a New Todo opens with its Title ready to type over.
  useEffect(() => {
    if (!focused || root.current!.contains(document.activeElement)) return;
    if (unwritten) title.current?.select();
    else root.current!.focus({ preventScroll: true });
  }, [focused, unwritten, path]);

  // The Todo may still be read: its Task takes the focus once its row is there.
  const hits = aimed?.path === path && shown !== undefined;
  const aimAt = useEffectEvent(() => {
    const at = { task: aimed!.task };
    const row = rowOf(at);
    row?.scrollIntoView({ block: 'nearest' });
    // In a Todo that cannot change nothing of the row takes the focus.
    if (can && row) focusRow(at);
    onAimed();
  });
  useEffect(() => {
    if (hits) aimAt();
  }, [hits, aimed]);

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
        // "Add a task", the tag field with nothing typed, and a readOnly Title have nothing of their own.
        const own =
          target.closest('[data-own-undo]') &&
          !(target as HTMLInputElement).readOnly &&
          (target as HTMLInputElement).value;
        if (inside && (target.dataset.dirty || own)) return;
        e.preventDefault();
        return goBack(e.shiftKey ? 'redo' : 'undo');
      }
      if (mod && !e.shiftKey && e.key === 'Enter') {
        const at = present();
        if (!editing || !at || taskIn(todo, at.task)?.completed !== undefined) return;
        e.preventDefault();
        // What is being typed in it is kept first.
        if (inside && target.dataset.field && at.sub !== DRAFT) target.blur();
        return actions.complete();
      }
      if (
        !editing ||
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
  if (!editing && drag !== null) setDrag(null);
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
    mark(at);
    followDrag(
      e,
      { boxes, from, scroller: root.current! },
      (to) => setDrag(to === null ? null : { at, to }),
      // Let go once the Todo is in Read mode, it drops nothing.
      (to) => !todos.get(path)?.read && change((todo) => moved(todo, at, to)),
    );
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
            readOnly={read}
            tabIndex={read ? -1 : undefined}
            onFocus={() => {
              mark(null);
              titled.current = ''; // back in the field, the same Title is meant again: the rename was undone, or failed
            }}
            onChange={(e) => typeName(e.currentTarget)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && read) return; // nothing typed to take back: it puts the Todo away
              if (e.key === 'Escape' && !unwritten) {
                // Esc takes back what was typed in a written Todo's Title, and the Todo stays.
                e.preventDefault();
                e.currentTarget.value = titleOf(path);
                return root.current!.focus({ preventScroll: true });
              }
              if (e.key === 'Escape') commitTitle(e.currentTarget); // and Esc puts the Todo away
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (!read) commitTitle(e.currentTarget);
              if (editing) adder.current?.focus();
              else root.current!.focus({ preventScroll: true });
            }}
            onBlur={(e) => {
              if (!read) commitTitle(e.currentTarget);
            }}
          />
          {/* A new Todo gets its file once something is typed, so tags wait until then. */}
          {!unwritten && shown && fault !== 'unreadable' && (
            // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- only hears its field take the focus
            <div onFocus={() => mark(null)} data-own-undo>
              <TagRow
                key={path}
                tags={todo.tags}
                readOnly={!editing}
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
              {editing && (
                <div className={cn(BLOCK, ROW)}>
                  <span className={LEAD}>
                    <Plus size={16} strokeWidth={1.5} className="text-graphite" aria-hidden />
                  </span>
                  <Input
                    ref={adder}
                    key={opening}
                    className="h-auto w-auto flex-1 rounded-none border-0 bg-transparent p-0"
                    aria-label="Add a task"
                    placeholder="Add a task"
                    data-stop
                    data-own-undo
                    onFocus={() => mark(null)}
                    onChange={(e) => {
                      untaken.current = e.currentTarget.value;
                    }}
                    onKeyDown={(e) => {
                      const field = e.currentTarget;
                      if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
                      if (e.key === 'Escape' && field.value) {
                        // Esc first takes back what was typed; the next one puts the Todo away.
                        e.preventDefault();
                        field.value = untaken.current = '';
                      }
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      // At the top of the Open tasks, the row ready for the next.
                      if (change((todo) => addTask(todo, field.value, new Date(), taskId(todo))))
                        field.value = untaken.current = '';
                    }}
                  />
                </div>
              )}
              {/* Another Todo's rows are new ones: what is typed in a field is saved to the Todo it is in. */}
              <div key={opening}>
                {listed.map((task) => {
                  const at = { task: task.id };
                  if (!editing)
                    return (
                      <TaskWords
                        key={task.id}
                        task={task}
                        now={now}
                        findFile={findFile}
                        menu={rowMenu}
                        onFocus={can ? () => mark(at) : undefined}
                        onFocusSubtask={can ? (sub) => mark({ task: task.id, sub }) : undefined}
                        onToggleTask={can ? () => complete(at) : undefined}
                        onToggleSubtask={
                          can ? (sub) => complete({ task: task.id, sub }) : undefined
                        }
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
                          disabled={!editing}
                          entries={() => entriesOf(task)}
                          onOpen={() => aim({ task: task.id })}
                        >
                          <TaskWords
                            task={task}
                            now={now}
                            findFile={findFile}
                            menu={rowMenu}
                            onFocus={() => mark({ task: task.id })}
                            onToggleTask={can ? () => reopen(task.id) : undefined}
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
          read={read}
          readOnly={!can}
          bookmarked={todo.bookmark}
          onCommand={onCommand}
          shortcutOf={shortcutOf}
        />
      )}
    </>
  );
}
