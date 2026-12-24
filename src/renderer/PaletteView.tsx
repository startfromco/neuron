import { useFormatForDisplay } from '@tanstack/react-hotkeys';
import { Plus, Search, type LucideIcon } from 'lucide-react';
import {
  createElement,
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
  CommandFooter,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';
import { conflicted, detailOf } from '../shared/notebook';
import type { Command } from './commands';
import { choiceRows, hintsFor, results, type Entry, type Option, type Result } from './palette';
import { fileIcon } from './rowIcon';

type Row = Result<Command> | ({ kind: 'option' } & Option);

/** A row's quiet part: a Folder, "conflicted copy". */
const dim = 'whitespace-nowrap text-label text-pencil';

type Props = {
  notes: Entry[];
  /** The Commands that apply where the user is. */
  commands: Command[];
  /** Recently opened Notes by path, newest first. */
  recent: string[];
  onOpen: (path: string) => void;
  /** Command+Enter on a Note: open it in the other Pane. Left out while a Drawing fills the window; the key then opens it as Enter does. */
  onBeside?: (path: string) => void;
  onRun: (command: Command) => void;
  onCreate: (title: string) => void;
  /** Hands the text to Search; until Search exists its row does nothing. */
  onSearch?: (text: string) => void;
  /** Lists these choices instead, the current one selected. With `onPreview` each is previewed on the page while arrowing; Enter picks it. */
  choice?: {
    options: Option[];
    /** The icon of the choice with this value. */
    icon: (value: string) => LucideIcon;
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

  function iconFor(row: Row): LucideIcon {
    if (row.kind === 'option') return choice!.icon(row.value);
    if (row.kind === 'note') return fileIcon(row.note.path);
    if (row.kind === 'command') return row.command.icon;
    return row.kind === 'create' ? Plus : Search;
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, rows.length - 1));
    else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0));
    else if (e.key === 'Enter' && e.metaKey && onBeside && rows[index]?.kind === 'note')
      onBeside(rows[index].note.path);
    else if (e.key === 'Enter') choose(rows[index]);
    else return;
    e.preventDefault(); // the window's Shortcuts skip a key used here
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* A field over one list, near the top of the window. In a low window the list gives way, so the footer stays in it. */}
      <DialogContent
        className="top-14 flex max-h-[calc(100%-72px)] w-[min(560px,calc(100%-32px))] flex-col overflow-hidden rounded-palette shadow-palette"
        aria-describedby={undefined}
        // A previewed choice is judged by the page, so the page stays clear.
        blur={!preview}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          field.current?.focus();
        }}
        // The keys are the field's, so a click on a row, a gap or the footer leaves it focused.
        onMouseDown={(e) => e.target !== field.current && e.preventDefault()}
        // Esc is the field's, like every other key here.
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        {/* Neuron's ranking feeds the rows; the selection is Neuron's index, which pointer hover sets. */}
        <CommandRoot
          className="min-h-0"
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
          <div id="palette-list" className="flex min-h-0 flex-col">
            <CommandList ref={listEl} label="Results">
              {rows.map((row, i) => (
                <CommandItem
                  // Keyed by place: cmdk reselects its first row when the selected one unmounts.
                  key={i}
                  ref={i === index ? selected : undefined}
                  value={String(i)}
                  disabled={row.kind === 'search' && !onSearch}
                  onMouseMove={() => setIndex(i)}
                  onSelect={() => choose(row)}
                >
                  {createElement(iconFor(row), {
                    size: 14,
                    strokeWidth: 2,
                    'aria-hidden': true,
                    className: 'shrink-0 self-center text-pencil',
                  })}
                  {row.kind === 'note' && (
                    <>
                      <span className="truncate">{row.note.title}</span>
                      {/* The icon says "drawing" to the eye; only "conflicted copy" stays as a word. */}
                      {detailOf(row.note.path) && (
                        <span className={conflicted(row.note.path) ? dim : 'sr-only'}>
                          {detailOf(row.note.path)}
                        </span>
                      )}
                      <span className={dim}>{row.note.folder}</span>
                    </>
                  )}
                  {row.kind === 'command' && (
                    <>
                      <span className="truncate">{row.command.name}</span>
                      {row.command.shortcut && (
                        <Kbd className="ml-auto self-center">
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
                    <span className={`truncate ${dim}`}>
                      {row.text ? `Search Notes for '${row.text}'` : 'Search Notes'}
                    </span>
                  )}
                </CommandItem>
              ))}
            </CommandList>
          </div>
          <CommandFooter>
            {hintsFor(shown, !!onBeside).map(({ keys, does }) => (
              <span key={does} className="flex items-center gap-1 whitespace-nowrap">
                {keys.map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
                {does}
              </span>
            ))}
          </CommandFooter>
        </CommandRoot>
      </DialogContent>
    </Dialog>
  );
}
