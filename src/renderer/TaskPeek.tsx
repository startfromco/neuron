import { ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useState, type ComponentProps } from 'react';
import {
  completedTasks,
  EMPTY_TODO,
  openTasks,
  readTodo,
  type Task,
  type Todo,
} from '../shared/todo';
import { isOverdue } from '../shared/due';
import { titleOf } from '../shared/notebook';
import { AttachmentChips, type FindFile } from './AttachmentChips';
import { DueChip } from './DuePicker';
import type { MenuState } from './RowMenu';
import { BLOCK, BOX, CHEVRON, FOLD, LEAD, ROW, SUBROW } from './taskRow';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';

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
export function FoldWords({ unfolded, count }: { unfolded: boolean; count: number }) {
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
export function TaskWords({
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
