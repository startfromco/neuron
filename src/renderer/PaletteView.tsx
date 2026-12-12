import { useFormatForDisplay } from '@tanstack/react-hotkeys';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  Command as CommandRoot,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';
import { detailOf } from '../shared/notebook';
import type { Command } from './commands';
import { choiceRows, results, type Entry, type Option, type Result } from './palette';

type Row = Result<Command> | ({ kind: 'option' } & Option);

/** A row's quiet part: a Folder, the `>` before a Command. */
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

  // Closing returns focus where it was, without a scroll (the Dialog's own return is off).
  useEffect(() => () => (before as HTMLElement | null)?.focus?.({ preventScroll: true }), [before]);

  // cmdk names its list and rows itself, so the field points at them once they are drawn.
  const [listbox, setListbox] = useState('');
  const listEl = useCallback((el: HTMLDivElement | null) => setListbox(el?.id ?? ''), []);
  const selected = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    field.current?.setAttribute('aria-activedescendant', selected.current?.id ?? '');
    selected.current?.scrollIntoView({ block: 'nearest' });
  }, [index, rows]);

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
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* A field over one list, near the top of the window. */}
      <DialogContent
        className="top-14 w-[min(560px,calc(100%-32px))] overflow-hidden rounded-palette shadow-palette"
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          field.current?.focus();
        }}
        onCloseAutoFocus={(e) => e.preventDefault()}
        // Esc is the field's, like every other key here.
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        {/* Neuron's ranking feeds the rows; the selection is Neuron's index, which pointer hover sets. */}
        <CommandRoot
          value={String(index)}
          label="Command palette"
          disablePointerSelection
          // cmdk's Home and End would move its own selection, not Neuron's.
          onKeyDown={(e) => (e.key === 'Home' || e.key === 'End') && e.preventDefault()}
        >
          <CommandInput
            ref={field}
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- it is an input
            role="combobox"
            aria-label="Command palette"
            aria-expanded="true"
            aria-controls={listbox}
            placeholder={choice ? '' : 'Go to a Note, or > for Commands'}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              // Typing selects the best match, under a first row that stays put.
              setIndex(first && e.target.value.trim() ? 1 : 0);
            }}
            onKeyDown={onKeyDown}
          />
          {/* cmdk names the listbox itself; this names the list for the bench. */}
          <div id="palette-list">
            <CommandList ref={listEl} label="Results">
              {rows.map((row, i) => (
                <CommandItem
                  // Keyed by place: cmdk reselects its first row when the selected one unmounts.
                  key={i}
                  ref={i === index ? selected : undefined}
                  value={String(i)}
                  disabled={row.kind === 'search' && !onSearch}
                  onMouseMove={() => setIndex(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onSelect={() => choose(row)}
                >
                  {row.kind === 'note' && (
                    <>
                      <span className="truncate">{row.note.title}</span>
                      {detailOf(row.note.path) && (
                        <span className={dim}>{detailOf(row.note.path)}</span>
                      )}
                      <span className={dim}>{row.note.folder}</span>
                    </>
                  )}
                  {row.kind === 'command' && (
                    <>
                      <span className={dim}>&gt;</span>
                      <span className="truncate">{row.command.name}</span>
                      {row.command.shortcut && (
                        <Kbd className="ml-auto self-center py-0">
                          {format(row.command.shortcut, { separatorToken: '' }) as string}
                        </Kbd>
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
                </CommandItem>
              ))}
            </CommandList>
          </div>
        </CommandRoot>
      </DialogContent>
    </Dialog>
  );
}
