import { ChevronDown, ChevronRight } from 'lucide-react';
import { Fragment, useEffect, useMemo, useState, type ComponentProps } from 'react';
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
import { detailsSegments } from './detailsText';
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

/** A Task's Details with web addresses underlined in the accent role and opened on click. */
function DetailsText({ text, interactive }: { text: string; interactive: boolean }) {
  const segments = useMemo(() => detailsSegments(text), [text]);
  return (
    <>
      {segments.map((segment, i) =>
        segment.url ? (
          <a
            key={i}
            href={segment.url}
            tabIndex={interactive ? undefined : -1}
            className={cn(
              'text-lit underline decoration-1 underline-offset-[3px]',
              interactive && 'cursor-pointer',
            )}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (interactive) void window.neuron.openWebAddress(segment.url!);
            }}
            onAuxClick={(e) => e.preventDefault()}
          >
            {segment.text}
          </a>
        ) : (
          <Fragment key={i}>{segment.text}</Fragment>
        ),
      )}
    </>
  );
}

/**
 * A Task shown as words (Read mode, Completed tasks, read-only Todos, and the Peek): a Completed
 * task's title is struck through in muted text. Checkboxes work only when `onToggleTask` /
 * `onToggleSubtask` are given. Without `menu`, nothing in it takes clicks or keys, as in the Peek.
 */
export function TaskWords({
  task,
  now,
  findFile,
  menu,
  onToggleTask,
  onToggleSubtask,
  onFocusSubtask,
  ...props
}: {
  task: Task;
  now: Date;
  findFile: FindFile;
  menu?: MenuState;
  onToggleTask?: () => void;
  onToggleSubtask?: (subtaskId: string) => void;
  onFocusSubtask?: (subtaskId: string) => void;
} & Omit<ComponentProps<'div'>, 'children' | 'className'>) {
  const completed = task.completed !== undefined;
  const interactive = menu !== undefined;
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
            disabled={!onToggleTask}
            aria-label={
              onToggleTask ? `${completed ? 'Reopen' : 'Complete'} ${task.title}` : task.title
            }
            onCheckedChange={onToggleTask}
          />
        </span>
        <div className={words}>
          <div className={cn(completed && 'text-pencil line-through')}>{task.title}</div>
          {task.details !== undefined && (
            <div className="text-small leading-normal text-pencil">
              <DetailsText text={task.details} interactive={interactive} />
            </div>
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
      {task.subtasks?.map(({ id, title, completed: done }) => {
        const canSubtask = !completed && onToggleSubtask !== undefined;
        return (
          <div
            key={id}
            className={SUBROW}
            data-subtask={id}
            onFocus={
              onFocusSubtask
                ? (e) => {
                    e.stopPropagation();
                    onFocusSubtask(id);
                  }
                : undefined
            }
          >
            <span className={LEAD}>
              <Checkbox
                className={BOX}
                tick={false}
                checked={done !== undefined}
                disabled={!canSubtask}
                aria-label={
                  canSubtask ? `${done !== undefined ? 'Reopen' : 'Complete'} ${title}` : title
                }
                onCheckedChange={canSubtask ? () => onToggleSubtask(id) : undefined}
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
        );
      })}
    </div>
  );
}
