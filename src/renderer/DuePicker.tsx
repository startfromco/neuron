import { Clock, Repeat as RepeatIcon } from 'lucide-react';
import { useId, useState } from 'react';
import {
  dateOf,
  dayOf,
  dueAt,
  dueDay,
  dueTime,
  chipOf,
  fullDateOf,
  isOverdue,
  repeatChoice,
  timeOf,
  UNITS,
  WEEKDAYS,
  weekdayOfDue,
  type Repeat,
  type Unit,
} from '../shared/due';
import { MAX_EVERY } from '../shared/todo';
import { Tip } from './Tip';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Toggle } from '@/components/ui/toggle';
import { cn } from '@/lib/utils';

/** A Task's Due date and Repeat, as its file holds them. */
export type Schedule = { due?: string; repeat?: Repeat };

/** A chip (DESIGN.md "Task list"): 12px words on the highlight, 6px corners. Its row sets the size: a button takes its font whole from around it. */
const CHIP = 'h-[22px] gap-1 rounded-row px-2 tabular-nums';
/** A Due date's chip, on a lighter grey while its Task is dragged on the highlight. */
const SET = 'bg-highlight group-data-dragging/task:bg-found';
/** Heavier as well as darker: "Today 09:00" reads the same before its time has passed and after. Over the font a Button takes whole from around it. */
const OVERDUE = 'font-semibold! text-error-ink';
const CHIPS = 'mt-1.5 flex items-center gap-1.5 font-ui text-label leading-none';
const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const CHOICES = [
  ['none', 'None'],
  ['day', 'Daily'],
  ['week', 'Weekly'],
  ['month', 'Monthly'],
  ['year', 'Yearly'],
  ['custom', 'Custom'],
] as const;

/** The words of a due chip, and the repeat icon of a Task that comes back. */
function ChipWords({ due, repeat, now }: Schedule & { due: string; now: Date }) {
  return (
    <>
      {chipOf(due, now)}
      {repeat && <RepeatIcon size={12} strokeWidth={2} aria-label="repeats" />}
    </>
  );
}

/**
 * The due chip of a Task that cannot change, a Completed one included: the same words, and the full
 * date under the pointer. `overdue` draws it semibold in error ink; a Completed task is never Overdue.
 */
export function DueChip({
  due,
  repeat,
  now,
  overdue,
}: Schedule & { due: string; now: Date; overdue: boolean }) {
  return (
    <div className={CHIPS}>
      <Tip label={fullDateOf(due, repeat)} side="bottom">
        <span
          className={cn(CHIP, SET, 'inline-flex items-center', overdue ? OVERDUE : 'text-pencil')}
          // The tooltip is the chip's to show from the keyboard too.
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
        >
          <ChipWords due={due} repeat={repeat} now={now} />
        </span>
      </Tip>
    </div>
  );
}

type Props = Schedule & {
  /** The moment the chips are worded from; it moves on at midnight and when a due time arrives. */
  now: Date;
  /** The Due date and Repeat chosen, each taking effect at once; both left out clears them. */
  onChange: (next: Schedule) => void;
};

/**
 * The scheduling row of a Task (spec section 27): "Today" and "Tomorrow" and a clock while it has no
 * Due date, its chip once it has one, and the picker either opens under the row. Set Due date opens
 * the picker too, so the Task list holds whether it is open.
 */
export function DueRow({
  due,
  repeat,
  now,
  onChange,
  open,
  onOpenChange,
}: Props & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const on = (days: number) =>
    onChange({ due: dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)) });
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {/* The picker hangs from the row, so it stays put when the clock gives way to the chip. */}
      <PopoverAnchor asChild>
        <div className={CHIPS}>
          {due ? (
            <Tip label={fullDateOf(due, repeat)} side="bottom">
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  className={cn(CHIP, SET, isOverdue(due, now) ? OVERDUE : 'text-pencil')}
                >
                  <ChipWords due={due} repeat={repeat} now={now} />
                </Button>
              </PopoverTrigger>
            </Tip>
          ) : (
            <>
              {(['Today', 'Tomorrow'] as const).map((day, i) => (
                <Button
                  key={day}
                  type="button"
                  className={cn(
                    CHIP,
                    'border border-solid border-field text-pencil hover:bg-code-paper',
                  )}
                  onClick={() => on(i)}
                >
                  {day}
                </Button>
              ))}
              <Tip label="Pick a Due date" side="bottom">
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    size="corner"
                    className="text-graphite hover:bg-code-paper hover:text-ink"
                    aria-label="Pick a Due date"
                  >
                    <Clock size={14} strokeWidth={1.3} aria-hidden />
                  </Button>
                </PopoverTrigger>
              </Tip>
            </>
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        collisionPadding={8}
        // In a short window it scrolls rather than run off the edge.
        className="box-border max-h-(--radix-popover-content-available-height) w-auto overflow-y-auto p-2"
      >
        <Picker
          due={due}
          repeat={repeat}
          now={now}
          onChange={(next) => {
            onChange(next);
            if (!next.due) onOpenChange(false); // cleared: there is nothing left to set
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The picker (spec section 27): a month, a time that may stay empty, a Repeat, and Clear. */
function Picker({ due, repeat, now, onChange }: Props) {
  const ids = useId();
  const day = due ? dueDay(due) : null;
  const time = due ? dueTime(due) : null;
  const choice = repeatChoice(repeat);
  // Custom shows once chosen, though "every 1 week" is what Weekly holds too.
  const [custom, setCustom] = useState(choice === 'custom');
  const shown = custom && repeat ? 'custom' : choice;
  /** The time as typed, until the field is left; null while it shows the Task's. */
  const [typed, setTyped] = useState<string | null>(null);
  const refused = typed !== null && timeOf(typed) === undefined;
  const commitTime = () => {
    if (typed === null || day === null) return;
    const read = timeOf(typed);
    setTyped(null);
    // What is no time of day is put back as it was.
    if (read !== undefined && read !== time) onChange({ due: dueAt(day, read), repeat });
  };
  const setRepeat = (next: Repeat | undefined) => due && onChange({ due, repeat: next });
  const row = 'flex items-center gap-2 px-1';
  const field = 'w-[120px] shrink-0';
  return (
    <div className="flex flex-col">
      <Calendar
        mode="single"
        // The picker opens with the keyboard on the chosen day, or today: the arrows move from there.
        // oxlint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        today={now}
        defaultMonth={day ? dateOf(day) : now}
        selected={day ? dateOf(day) : undefined}
        // A click on the chosen day keeps it: Clear is how a Due date goes.
        onSelect={(date) => date && onChange({ due: dueAt(dayOf(date), time), repeat })}
      />
      <div className="mt-2 flex flex-col gap-2 border-t border-rule pt-2">
        <div className={row}>
          <Label className="grow" htmlFor={`${ids}time`}>
            Time
          </Label>
          <Input
            id={`${ids}time`}
            className={cn(field, refused && 'border-error-ink focus:border-error-ink')}
            placeholder="No time"
            disabled={day === null}
            aria-invalid={refused}
            value={typed ?? time ?? ''}
            onChange={(e) => setTyped(e.currentTarget.value)}
            onBlur={commitTime}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              commitTime();
            }}
          />
        </div>
        <div className={row}>
          <Label className="grow" htmlFor={`${ids}repeat`}>
            Repeat
          </Label>
          <Select
            disabled={day === null}
            value={shown}
            onValueChange={(picked: (typeof CHOICES)[number][0]) => {
              setCustom(picked === 'custom');
              if (picked === 'none') return setRepeat(undefined);
              // Custom starts from the Repeat there is, or from every week on the Due date's weekday.
              if (picked === 'custom') return setRepeat(repeat ?? { every: 1, unit: 'week' });
              setRepeat({ every: 1, unit: picked });
            }}
          >
            <SelectTrigger id={`${ids}repeat`} className={field}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CHOICES.map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {shown === 'custom' && repeat && due && (
          <>
            <div className={row}>
              <Label className="grow" htmlFor={`${ids}every`}>
                Every
              </Label>
              <Input
                id={`${ids}every`}
                className="w-10 shrink-0 tabular-nums"
                inputMode="numeric"
                // Kept by the number it shows, so one put right by hand shows as it was kept.
                key={repeat.every}
                defaultValue={repeat.every}
                onBlur={(e) => {
                  const every = Math.floor(Number(e.currentTarget.value));
                  if (every >= 1 && every <= MAX_EVERY && every !== repeat.every)
                    setRepeat({ ...repeat, every });
                  else e.currentTarget.value = String(repeat.every);
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  e.currentTarget.blur();
                }}
              />
              <Select
                value={repeat.unit}
                onValueChange={(unit: Unit) => setRepeat({ every: repeat.every, unit })}
              >
                <SelectTrigger className={field} aria-label="Unit">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {UNITS.map((unit) => (
                    <SelectItem key={unit} value={unit}>
                      {unit}s
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {repeat.unit === 'week' && (
              <fieldset
                className="m-0 flex min-w-0 items-center justify-between border-0 px-1 py-0"
                aria-label="On"
              >
                {WEEKDAYS.map((weekday, i) => {
                  // With none picked it falls on the Due date's weekday, which then shows as picked.
                  const days = repeat.days?.length ? repeat.days : [weekdayOfDue(due)];
                  const pressed = days.includes(weekday);
                  return (
                    <Toggle
                      key={weekday}
                      className="size-7 rounded-row text-label text-graphite hover:bg-highlight"
                      aria-label={DAY_NAMES[i]}
                      pressed={pressed}
                      onPressedChange={() => {
                        const next = pressed
                          ? days.filter((d) => d !== weekday)
                          : [...days, weekday];
                        // The last weekday stays: a weekly Repeat falls on one at least.
                        if (next.length) setRepeat({ ...repeat, days: next });
                      }}
                    >
                      {DAY_LETTERS[i]}
                    </Toggle>
                  );
                })}
              </fieldset>
            )}
          </>
        )}
        {day !== null && (
          <Button
            type="button"
            variant="bordered"
            size="action"
            className="mt-1 w-full enabled:hover:bg-highlight"
            onClick={() => onChange({})}
          >
            Clear
          </Button>
        )}
      </div>
    </div>
  );
}
