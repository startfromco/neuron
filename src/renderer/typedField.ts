import { useLayoutEffect, useRef, useState, type ChangeEvent, type FocusEvent } from 'react';

/** What is being typed in a field, until it is left. */
type Typed<Place> = {
  text: string;
  /** What the file held when the typing began. */
  from: string;
  place: Place;
};

/**
 * A field that holds one value of a file, on Settings or the Themes screen: saved when it is left, and
 * also when it goes while it is typed in, as when a Shortcut leaves the View. It follows the file, but
 * never under the person typing in it, and one left untouched or put back by Esc saves nothing.
 */
export function useTypedField<Place = undefined>(props: {
  /** As the file has it. */
  value: string;
  /** Which of several values the field shows, where that can change while it is typed in. */
  place?: Place;
  /** Saves `text` for the `place` it was typed for, or says why it is refused. */
  save: (text: string, place: Place) => string | null;
}) {
  const { value } = props;
  const place = props.place as Place;
  const field = useRef<HTMLInputElement>(null);
  const typed = useRef<Typed<Place> | null>(null);
  // Why the text was refused, and what it was typed over: said until that changes.
  const [refused, setRefused] = useState<{ why: string; over: string; place: Place } | null>(null);
  if (refused && (refused.over !== value || refused.place !== place)) setRefused(null);

  /** Shows the file's value, which is then also what Esc puts back. */
  const follow = () => {
    field.current!.defaultValue = value;
    field.current!.value = value;
  };
  /** Whether `was` is a change: neither what it was typed over nor what the file holds by now. */
  const changes = (was: Typed<Place>) =>
    was.text !== was.from &&
    was.text.trim() !== was.from &&
    !(was.place === place && was.text.trim() === value);
  /** Ends the typing: saves a change. Returns why it is refused, or null. */
  const finish = (was: Typed<Place>) =>
    changes(was) ? props.save(was.text.trim(), was.place) : null;

  // A refused text stays, to be corrected, until the file changes.
  useLayoutEffect(() => {
    if (!typed.current) follow();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only a change of the value moves the field
  }, [value, place]);
  // A field that goes while it is typed in gets no blur. It is saved as the last render would.
  const latest = useRef(finish);
  useLayoutEffect(() => {
    latest.current = finish;
  });
  useLayoutEffect(
    () => () => {
      if (typed.current) latest.current(typed.current);
      typed.current = null;
    },
    [],
  );

  return {
    /** Why what was typed is not saved. */
    refused: refused?.why ?? null,
    /** Lets go of what was typed, and of what was wrong with it. */
    drop() {
      typed.current = null;
      setRefused(null);
      follow();
    },
    input: {
      ref: field,
      defaultValue: value,
      onChange(e: ChangeEvent<HTMLInputElement>) {
        typed.current = {
          ...(typed.current ?? { from: value, place }),
          text: e.currentTarget.value,
        };
      },
      onBlur(e: FocusEvent<HTMLInputElement>) {
        const was = typed.current;
        if (!was) return;
        typed.current = null;
        // Esc has put the field back, so there is nothing to save.
        const change = e.currentTarget.value === was.text && changes(was);
        const why = change ? finish(was) : null;
        const here = was.place === place;
        setRefused(why !== null && here ? { why, over: value, place } : null);
        // A change stays as typed until the file has it; anything else shows the file again.
        if (!change || !here) follow();
        else e.currentTarget.defaultValue = value;
      },
    },
  };
}
