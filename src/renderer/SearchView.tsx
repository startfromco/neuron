// The results are a two-line list that loads more on scroll, which a native select cannot draw.
/* oxlint-disable jsx-a11y/prefer-tag-over-role */
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import {
  MATCH_END,
  MATCH_START,
  parentOf,
  type SearchHit,
  type SearchResults,
} from '../shared/notebook';
import { Input } from '@/components/ui/input';
import { Item, ItemDescription, ItemTitle } from '@/components/ui/item';

const PAGE = 50;

const line = 'm-0 mx-auto box-border w-full max-w-[600px] px-4 pt-1.5 text-small text-graphite';

/** Text with the matched words marked by the index, drawn with the `searchMatch` tint. */
function marked(text: string) {
  return text.split(MATCH_START).map((part, i) => {
    if (i === 0) return part;
    const [match, rest] = part.split(MATCH_END);
    return (
      <Fragment key={i}>
        <mark className="rounded-mark bg-found text-inherit">{match}</mark>
        {rest}
      </Fragment>
    );
  });
}

// Clicking a row leaves the cursor in the field.
const keepFocus = (e: MouseEvent) => e.preventDefault();

type Props = {
  /** False while a result is open: Search stays mounted, so it comes back with its results and selection. */
  shown: boolean;
  query: string;
  onQuery: (text: string) => void;
  onOpen: (path: string) => void;
  /** Command+Enter: open the result in the other Pane. */
  onBeside: (path: string) => void;
  /** Its Pane has focus, so the field may take it. */
  focused: boolean;
  /** Esc: Search closes and its query clears. */
  onClose: () => void;
  /** The selected result, for the Peek in the other Pane; null when none is this query's. */
  onSelect: (path: string | null) => void;
};

/** The Search View: a field, then the Notes that match, best first. */
export function Search({
  shown,
  query,
  onQuery,
  onOpen,
  onBeside,
  focused,
  onClose,
  onSelect,
}: Props) {
  // `archive` holds the Archive's hits once asked for, listed below the others.
  const [results, setResults] = useState<
    SearchResults & { query: string | null; more: boolean; archive: SearchHit[] | null }
  >({ query: null, hits: [], indexing: null, archived: 0, more: false, archive: null });
  const [selected, setSelected] = useState(0);
  const [selectedFor, setSelectedFor] = useState(query);
  if (selectedFor !== query) {
    setSelectedFor(query); // a new query, typed or handed over by the palette, selects its first result
    setSelected(0);
  }
  const [changed, setChanged] = useState(0);
  const loading = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  // The cursor belongs in the field whenever Search shows.
  useEffect(() => {
    if (shown && focused) field.current?.focus();
  }, [shown, focused]);

  useEffect(() => window.neuron.onSearchChanged(() => setChanged((n) => n + 1)), []);

  // shortcut: an index change refetches only the first page, dropping any loaded by scrolling; fine while changes are rare with Search open.
  useEffect(() => {
    let current = true;
    void window.neuron.search(query, 0).then((r) => {
      if (current) setResults({ ...r, query, more: r.hits.length === PAGE, archive: null });
    });
    return () => {
      current = false;
    };
  }, [query, changed]);

  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  function loadMore() {
    const el = list.current;
    if (!el || !results.more || loading.current) return;
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 200) return;
    loading.current = true;
    const from = results.query!;
    void window.neuron.search(from, results.hits.length).then((r) => {
      loading.current = false;
      setResults((prev) =>
        prev.query === from
          ? { ...prev, hits: [...prev.hits, ...r.hits], more: r.hits.length === PAGE }
          : prev,
      );
    });
  }

  // shortcut: the Archive's hits come in one page of 50; page them like the rest if Archives grow that matchy.
  function showArchive() {
    const from = results.query!;
    void window.neuron.search(from, 0, true).then((r) => {
      setResults((prev) => (prev.query === from ? { ...prev, archive: r.hits } : prev));
    });
  }

  const hits = [...results.hits, ...(results.archive ?? [])];
  // The last row offers the Archive's matches until they are shown.
  const offer = !results.more && !results.archive && results.archived > 0;
  const rows = hits.length + Number(offer);
  const index = Math.min(selected, rows - 1);
  const choose = (i: number) => (hits[i] ? onOpen(hits[i].path) : showArchive());
  // Only once the results are this query's, so a new query never tints the old selection.
  const peeked = (query.trim() && results.query === query && hits[index]?.path) || null;
  useEffect(() => onSelect(peeked), [peeked, onSelect]);

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && e.metaKey && !e.ctrlKey && !e.altKey && hits[index])
      onBeside(hits[index].path);
    else if (e.metaKey || e.ctrlKey || e.altKey) return;
    else if (e.key === 'ArrowDown') setSelected(Math.min(index + 1, rows - 1));
    else if (e.key === 'ArrowUp') setSelected(Math.max(index - 1, 0));
    else if (e.key === 'Enter' && index >= 0) choose(index);
    // An expanded combobox keeps Esc from the page's hotkeys, so the field closes Search itself.
    else if (e.key === 'Escape') onClose();
    else return;
    e.preventDefault();
  }

  return (
    // On top of the Explorer or the Editor: the field above the results in one centred column.
    <div
      className="search absolute inset-0 flex bg-paper [&[hidden]]:hidden"
      hidden={!shown}
      data-query={results.query ?? undefined}
      data-indexing={results.indexing ? '' : undefined}
    >
      {/* The list's selection steps back to code paper once the field loses focus. */}
      <div className="group/list flex min-w-0 flex-1 flex-col">
        <div className="mx-auto box-border w-full max-w-[600px] px-4 pt-6">
          {/* Fields draw their edge in graphite: rule is too quiet to find an empty field by. */}
          <Input
            ref={field}
            className="search-field h-auto w-full rounded-row bg-transparent px-2.5 py-2 text-body leading-[inherit] focus:border-focus"
            type="search"
            role="combobox"
            aria-label="Search"
            aria-expanded={rows > 0}
            aria-controls="search-results"
            aria-activedescendant={rows ? `hit-${index}` : undefined}
            placeholder="Search Notes"
            spellCheck={false}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {results.indexing && (
            <p className="m-0 pt-2.5 text-small text-graphite">
              Indexing {results.indexing.done.toLocaleString()} of{' '}
              {results.indexing.total.toLocaleString()} Notes…
            </p>
          )}
        </div>
        {!query.trim() ? (
          <p className={line}>Type words to find Notes; #tag filters, "quotes" match a phrase</p>
        ) : results.query === query && !rows ? (
          <p className={line}>No matches</p>
        ) : (
          <div
            ref={list}
            id="search-results"
            className="m-0 flex-1 cursor-default list-none overflow-auto px-[max(16px,calc(50%-284px))] pt-3 pb-6"
            role="listbox"
            aria-label="Results"
            onScroll={loadMore}
          >
            {hits.map((hit, i) => (
              // The field handles the keys, pointing at this row with aria-activedescendant.
              // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
              <Item
                key={hit.path}
                id={`hit-${i}`}
                role="option"
                tabIndex={-1}
                aria-selected={i === index}
                className="h-auto flex-col items-stretch gap-0 py-1.5"
                onMouseDown={keepFocus}
                // A click selects, for the Peek; a double-click opens, as Enter does.
                onClick={() => setSelected(i)}
                onDoubleClick={() => choose(i)}
              >
                <div className="flex min-w-0 gap-2">
                  <ItemTitle className="max-w-[70%] flex-none">{marked(hit.title)}</ItemTitle>
                  <ItemDescription className="min-w-0 flex-initial truncate text-graphite text-[length:inherit] normal-nums">
                    {i < results.hits.length
                      ? parentOf(hit.path)
                      : ['Archive', parentOf(hit.path.slice(hit.path.indexOf('/') + 1))]
                          .filter(Boolean)
                          .join(' · ')}
                  </ItemDescription>
                </div>
                <ItemDescription className="truncate text-small normal-nums">
                  {marked(hit.excerpt)}
                </ItemDescription>
              </Item>
            ))}
            {offer && (
              // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
              <Item
                id={`hit-${hits.length}`}
                role="option"
                tabIndex={-1}
                aria-selected={index === hits.length}
                className="h-auto py-1.5 text-small text-graphite"
                onMouseDown={keepFocus}
                onClick={showArchive}
              >
                Show {results.archived.toLocaleString()}{' '}
                {results.archived === 1 ? 'match' : 'matches'} in Archive
              </Item>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
