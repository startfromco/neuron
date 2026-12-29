import { useEffect, useRef, useState, type RefObject } from 'react';
import { Textarea } from '@/components/ui/textarea';

/** How long typing rests before it is kept, as a Note's is. */
const REST = 1000;

/** Hands on what a field holds: `letGo` as in `OpenTaskList`, `commit` to end the edit now. */
export type Keeper = (how?: 'letGo' | 'commit') => void;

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
  /** Set while it holds typing. */
  keeperRef: RefObject<Keeper | null>;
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
export function Field({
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
  const keep: Keeper = (how) => {
    if (how === 'commit') return commit();
    const letGo = how === 'letGo';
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
export function DraftField({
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
