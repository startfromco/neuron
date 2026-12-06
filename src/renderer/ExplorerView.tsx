import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ExplorerState, Folder } from '../shared/notebook';
import { jump, press, reveal, visibleRows, type Selection } from './explorer';

const ROW = 30;
const TYPING_PAUSE = 1000;
const KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter']);

const sidelines = (depth: number) => (
  <span className="sidelines">
    {Array.from({ length: depth }, (_, d) => (
      <i key={d} />
    ))}
  </span>
);

function shortDate(ms: number) {
  const date = new Date(ms);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'today';
  if (date.toDateString() === yesterday.toDateString()) return 'yesterday';
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });
}

type Props = {
  /** The saved list and unfolded Folders, drawn at once. */
  saved: ExplorerState;
  /** The selected row's path; null is the Notebook root. */
  selected: string | null;
  onSelect: (path: string) => void;
  onOpen: (path: string) => void;
  /** Another View is on top: the Explorer keeps its place but takes no focus. */
  covered: boolean;
};

/** The Explorer View: the whole Notebook as one list in which Folders unfold in place. */
export function Explorer({ saved, selected, onSelect, onOpen, covered }: Props) {
  const [tree, setTree] = useState<Folder | null>(saved.tree);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set(saved.unfolded));
  const s: Selection = { selected: selected ?? '', unfolded };
  const typed = useRef({ text: '', at: 0 });
  const scroller = useRef<HTMLDivElement>(null);

  // Draw from the saved list at once, then correct it from a fresh read.
  useEffect(() => {
    const draw = (next: Folder | null) => {
      if (!next) return;
      setTree(next);
      // Two frames: the Explorer is painted before the app counts as usable. Main heeds only the first.
      requestAnimationFrame(() => requestAnimationFrame(() => window.neuron.usable()));
    };
    draw(saved.tree);
    void window.neuron.rescan().then(draw);
  }, [saved]);

  // A row selected from outside (put away, launch) shows with its Folders unfolded.
  useLayoutEffect(() => {
    if (selected) setUnfolded((prev) => reveal(prev, selected));
  }, [selected]);

  useEffect(() => {
    void window.neuron.saveUnfolded([...unfolded]);
  }, [unfolded]);

  useEffect(() => {
    if (!covered) scroller.current?.focus(); // focus is never lost on put away
  }, [covered]);

  const rows = useMemo(() => (tree ? visibleRows(tree, s.unfolded) : []), [tree, s.unfolded]);
  const index = Math.max(
    0,
    rows.findIndex((row) => row.item.path === s.selected),
  );
  const emptyOpen = (i: number) => {
    const item = rows[i]?.item;
    return item?.kind === 'folder' && item.children.length === 0 && s.unfolded.has(item.path);
  };

  // TanStack Virtual returns fresh functions each render, which the React Compiler cannot memoise; we do not use the compiler.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (emptyOpen(i) ? 2 * ROW : ROW),
    getItemKey: (i) => rows[i]!.item.path,
    paddingStart: 24,
    paddingEnd: 24,
  });

  useEffect(() => {
    if (rows.length) virtualizer.scrollToIndex(index); // also after an unfold, so "Empty folder" shows
  }, [virtualizer, index, rows]);

  function update(next: Selection) {
    setUnfolded(next.unfolded);
    if (next.selected !== s.selected) onSelect(next.selected);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const now = performance.now();
    if (now - typed.current.at > TYPING_PAUSE) typed.current.text = '';
    if (e.key.length === 1 && (e.key !== ' ' || typed.current.text)) {
      typed.current = { text: typed.current.text + e.key, at: now };
      onSelect(jump(rows, rows[index]?.item.path ?? '', typed.current.text));
    } else if (e.key === 'Enter' && rows[index]?.item.kind === 'note') {
      onOpen(rows[index].item.path);
    } else if (KEYS.has(e.key)) {
      update(press(rows, { ...s, selected: rows[index]?.item.path ?? '' }, e.key));
    } else return;
    e.preventDefault();
  }

  return (
    <div
      ref={scroller}
      className="explorer"
      role="tree"
      aria-label="Explorer"
      tabIndex={0}
      inert={covered}
      aria-activedescendant={rows.length ? `row-${index}` : undefined}
      onKeyDown={onKeyDown}
    >
      <div className="column" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map(({ index: i, key, start, size }) => {
          const { item, depth } = rows[i]!;
          const open = item.kind === 'folder' && s.unfolded.has(item.path);
          return (
            <div
              key={key}
              className="slot"
              style={{ height: size, transform: `translateY(${start}px)` }}
            >
              {/* Keys are handled once, on the tree, which points at this row with aria-activedescendant. */}
              {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events */}
              <div
                id={`row-${i}`}
                tabIndex={-1}
                className={i === index ? 'row selected' : 'row'}
                role="treeitem"
                aria-level={depth + 1}
                aria-selected={i === index}
                aria-expanded={item.kind === 'folder' ? open : undefined}
                data-path={item.path}
                onClick={() => onSelect(item.path)}
                onDoubleClick={() =>
                  item.kind === 'note'
                    ? onOpen(item.path)
                    : update(press(rows, { ...s, selected: item.path }, 'Enter'))
                }
              >
                {sidelines(depth)}
                <span className="chevron">{item.kind === 'folder' ? (open ? '▾' : '▸') : ''}</span>
                <span className="title">{item.name}</span>
                <span className="detail">
                  {item.kind === 'folder' ? item.children.length : shortDate(item.modified)}
                </span>
              </div>
              {emptyOpen(i) && (
                <div className="row empty">
                  {sidelines(depth + 1)}
                  <span className="chevron" />
                  Empty folder
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
