import { useFormatForDisplay } from '@tanstack/react-hotkeys';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { conflicted, isDrawing } from '../shared/notebook';
import type { Command } from './commands';
import { choiceRows, results, type Entry, type Option, type Result } from './palette';

type Row = Result<Command> | ({ kind: 'option' } & Option);

/** A row's quiet part: a Folder, the `>` before a Command, its Shortcut. */
const dim = 'whitespace-nowrap text-label text-pencil';

type Props = {
  notes: Entry[];
  /** The Commands that apply where the user is. */
  commands: Command[];
  /** Recently opened Notes by path, newest first. */
  recent: string[];
  onOpen: (path: string) => void;
  /** Command+Enter on a Note: open it in the other Pane. */
  onBeside: (path: string) => void;
  onRun: (command: Command) => void;
  onCreate: (title: string) => void;
  /** Hands the text to Search; until Search exists its row does nothing. */
  onSearch?: (text: string) => void;
  /** Lists these choices instead, the current one selected; each is previewed while arrowing and Enter picks it. */
  choice?: {
    options: Option[];
    current?: string;
    onPreview?: (value: string) => void;
    onPick: (value: string) => void;
    /** A row that stays on top whatever is typed. */
    first?: Option;
    /** Offers "Create Folder '…'" when nothing matches what is typed. */
    onCreate?: (text: string) => void;
  };
  onClose: () => void;
};

/** The Command palette: one field over one list of Notes and Commands. Esc, arrows and Enter are its own. */
export function Palette({
  notes,
  commands,
  recent,
  onOpen,
  onBeside,
  onRun,
  onCreate,
  onSearch,
  choice,
  onClose,
}: Props) {
  const [query, setQuery] = useState('');
  const start = () =>
    Math.max(0, choice?.options.findIndex((o) => o.value === choice.current) ?? 0);
  const first = choice?.first;
  const creates = !!choice?.onCreate;
  const [index, setIndex] = useState(start);
  // A Command that lists choices keeps the palette open: start afresh on its list.
  const list = choice?.options.map((o) => o.value).join();
  const [listing, setListing] = useState(list);
  if (listing !== list) {
    setListing(list);
    setQuery('');
    setIndex(start());
  }
  // Read while rendering, before the field takes focus; Esc returns focus exactly here.
  const [before] = useState(() => document.activeElement);
  const field = useRef<HTMLInputElement>(null);
  const format = useFormatForDisplay();
  const options = choice?.options;
  const rows = useMemo<Row[]>(
    () =>
      options
        ? choiceRows(options, query, first, creates)
        : results(query, notes, commands, recent),
    [query, notes, commands, recent, options, first, creates],
  );
  const shown = rows[index];
  const previewed = shown?.kind === 'option' ? shown.value : undefined;
  const preview = choice?.onPreview;
  useEffect(() => {
    if (previewed !== undefined) preview?.(previewed);
  }, [previewed]); // oxlint-disable-line react-hooks/exhaustive-deps -- a new render's onPreview is the same action

  useEffect(() => {
    field.current?.focus();
    return () => (before as HTMLElement | null)?.focus?.({ preventScroll: true });
  }, [before]);

  useEffect(() => {
    document.getElementById(`palette-${index}`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  function choose(row: Row | undefined) {
    if (row?.kind === 'option') choice?.onPick(row.value);
    else if (row?.kind === 'note') onOpen(row.note.path);
    else if (row?.kind === 'command') onRun(row.command);
    else if (row?.kind === 'create') (choice?.onCreate ?? onCreate)(row.text);
    else if (row?.kind === 'search') onSearch?.(row.text);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, rows.length - 1));
    else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0));
    else if (e.key === 'Enter' && e.metaKey && rows[index]?.kind === 'note')
      onBeside(rows[index].note.path);
    else if (e.key === 'Enter') choose(rows[index]);
    else return;
    e.preventDefault(); // the window's Shortcuts skip a key used here
  }

  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- Esc closes it from the field
    <div className="fixed inset-0 z-10" onClick={(e) => e.target === e.currentTarget && onClose()}>
      {/* A <dialog> shown modal would take Esc and the top layer from the palette's own handling. */}
      {/* A field over one list, near the top of the window. */}
      <div
        className="mx-auto mt-14 w-[min(560px,calc(100%-32px))] overflow-hidden rounded-palette border border-rule bg-sheet shadow-palette"
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
      >
        <input
          ref={field}
          className="box-border w-full border-0 border-b border-rule bg-transparent px-3.5 py-3 text-ink [font-family:inherit] [font-style:inherit] [font-weight:inherit] text-body leading-[inherit] outline-none"
          role="combobox"
          aria-label="Command palette"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={`palette-${index}`}
          placeholder={choice ? '' : 'Go to a Note, or > for Commands'}
          value={query}
          spellCheck={false}
          onChange={(e) => {
            setQuery(e.target.value);
            // Typing selects the best match, under a first row that stays put.
            setIndex(first && e.target.value.trim() ? 1 : 0);
          }}
          onKeyDown={onKeyDown}
        />
        {/* Rows hold a Folder path and a Shortcut beside the name, which <select> cannot show. */}
        <div
          id="palette-list"
          className="max-h-[360px] overflow-auto p-1.5"
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
          role="listbox"
          aria-label="Results"
        >
          {rows.map((row, i) => (
            // Keys are handled once, on the field, which points at this row with aria-activedescendant.
            // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
            <div
              key={
                row.kind === 'note'
                  ? row.note.path
                  : row.kind === 'command'
                    ? row.command.name
                    : row.kind === 'option'
                      ? row.value
                      : row.kind
              }
              id={`palette-${i}`}
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
              role="option"
              tabIndex={-1}
              aria-selected={i === index}
              aria-disabled={row.kind === 'search' && !onSearch}
              className="flex cursor-default items-baseline gap-2.5 rounded-row px-2 py-[5px] aria-selected:bg-highlight"
              onMouseMove={() => setIndex(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(row)}
            >
              {row.kind === 'note' && (
                <>
                  <span className="truncate">{row.note.title}</span>
                  {isDrawing(row.note.path) && (
                    <span className={dim}>
                      {conflicted(row.note.path) ? 'conflicted copy' : 'drawing'}
                    </span>
                  )}
                  <span className={dim}>{row.note.folder}</span>
                </>
              )}
              {row.kind === 'command' && (
                <>
                  <span className={dim}>&gt;</span>
                  <span className="truncate">{row.command.name}</span>
                  {row.command.shortcut && (
                    <kbd className={`${dim} ml-auto [font-family:inherit]`}>
                      {format(row.command.shortcut, { separatorToken: '' }) as string}
                    </kbd>
                  )}
                </>
              )}
              {row.kind === 'option' && <span className="truncate">{row.label}</span>}
              {row.kind === 'create' && (
                <span className="truncate">
                  Create {choice ? 'Folder' : 'Note'} '{row.text}'
                </span>
              )}
              {row.kind === 'search' && (
                <span className={`truncate ${dim}`}>Search Notes for '{row.text}'</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
