import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Input } from '@/components/ui/input';
import { Item, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { RowIcon } from './rowIcon';
import { RowMenu, type Menu } from './RowMenu';
import { conflicted, detailOf, type ExplorerState, type Folder } from '../shared/notebook';
import {
  afterLeaving,
  allFolders,
  anyUnfolded,
  click,
  dropOn,
  typeName,
  draftPath,
  itemCount,
  jump,
  press,
  movedFolds,
  rightClick,
  positions,
  reveal,
  visibleRows,
  withDraft,
  type Draft,
  type Selection,
} from './explorer';

const ROW = 30;
const NONE: readonly string[] = [];
const TYPING_PAUSE = 1000;
const KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter']);
// How long a drag rests on a folded Folder before it unfolds.
const SPRING = 600;
// The paths being dragged, shared by both Panes' Explorers; null when no row is dragged, so a drag from Finder is never taken.
let dragging: readonly string[] | null = null;
// The drag's own type: `dragging` alone could outlast a drag whose row scrolled away before it ended.
const ROWS = 'application/x-neuron-rows';
const ours = (e: DragEvent) => (e.dataTransfer.types.includes(ROWS) ? dragging : null);

// The Explorer: one centred column, rows a fixed 30px so the list can be virtualised.
// The room a scrollbar takes, kept on both sides whether or not one shows: the list stays centred, and in line with its header.
const gutters = '[scrollbar-gutter:stable_both-edges]';
// `.explorer` is a hook for bench; `group/list` steps a selected Item back when keys go elsewhere.
export const explorerList = `explorer group/list h-full overflow-auto ${gutters} outline-none cursor-default select-none`;
// As wide as the Editor's column (its text plus the 16px gutters), so a Split lines up.
export const column = 'column relative box-border max-w-[calc(var(--editor-width)+2rem)] mx-auto';
// The empty list's one quiet line.
export const empty = 'text-pencil text-label';
// The name of a new or renamed row, typed where the text will sit, in a sheet box with an
// ink edge so the row reads as being edited.
const field =
  'flex-[1_0_8em] truncate w-full h-auto -mx-1 px-1 py-0 border border-ink focus:border-ink rounded-field bg-sheet text-inherit';

// One 24px step per level, each line under the centre of its parent Folder's chevron (ItemMedia is 14px).
// Deeper than the column allows, the Sidelines give way before the Title does.
const sidelines = (depth: number) => (
  <span className="sidelines flex self-stretch min-w-0 overflow-hidden -mr-1">
    {Array.from({ length: depth }, (_, d) => (
      <i key={d} className="flex-none w-[10px] ml-[13px] border-l border-l-rule" />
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
  /** The Notebook, or null before the first read. */
  tree: Folder | null;
  /** The Folders unfolded at launch. */
  saved: Pick<ExplorerState, 'unfolded'>;
  /** The current row's path; null is the Notebook root. */
  selected: string | null;
  /** The Selection when several rows are selected, the current row among them; empty when it stands alone. */
  paths?: readonly string[];
  /** Where a ⇧ range starts; null is the current row. */
  anchor?: string | null;
  /** `several` comes with a Selection of several rows; left out, `path` is selected alone. */
  onSelect: (path: string, several?: { paths: string[]; anchor: string }) => void;
  onOpen: (path: string) => void;
  /** Another View is on top: the Explorer keeps its place but takes no focus. */
  covered: boolean;
  /** Its Pane has focus, so the Explorer may take it. */
  focused: boolean;
  /** New Folder, or New Note or New Drawing from the Row menu: the new row, its name ready to type. */
  draft: Draft | null;
  /** The name typed on Enter, or null on Esc or leaving the row. */
  onDraft: (name: string | null) => void;
  /** The row whose name is being edited in place by Rename. */
  renaming: string | null;
  /** The new name on Enter, or null on Esc, leaving the row or no change. */
  onRename: (name: string | null) => void;
  /** The View's name, for the list's label: the Archive View is this list too. */
  label?: string;
  /** A quiet word on the selected row naming what its Command does there, as "Unarchive". */
  action?: string;
  /** Keeps the unfolded Folders for the next launch. */
  onUnfolded?: (paths: string[]) => void;
  /** The last rename or move, each item of a batch in order, so an unfolded Folder stays unfolded at its new path. */
  moved?: { from: string; to: string }[] | null;
  /** Expand or Collapse all Folders: unfold every Folder, or fold them all. */
  fold?: { open: boolean } | null;
  /** Buttons above the list, by whether any Folder shows unfolded; only the main Explorer has them, not the Archive, Trash or Attachments. */
  header?: (unfolded: boolean) => ReactNode;
  /** The Row menu on a right-click. */
  menu: Menu;
  /** A drop of dragged rows: the paths that move and their Folder. Left out, rows neither drag nor take drops. */
  onDrop?: (paths: string[], folder: string) => void;
};

const KINDS = { folder: 'Folder', note: 'Note', drawing: 'Drawing', todo: 'Todo' } as const;

/** The Explorer View: the whole Notebook as one list in which Folders unfold in place. */
export function Explorer({
  tree,
  saved,
  selected,
  paths = NONE,
  anchor = null,
  onSelect,
  onOpen,
  covered,
  focused,
  draft,
  onDraft,
  renaming,
  onRename,
  label = 'Explorer',
  action,
  onUnfolded,
  moved,
  fold,
  header,
  menu,
  onDrop,
}: Props) {
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set(saved.unfolded));
  const s: Selection = {
    selected: selected ?? '',
    unfolded,
    paths: paths.length ? paths : undefined,
    anchor: anchor ?? undefined,
  };
  const typed = useRef({ text: '', at: 0 });
  const scroller = useRef<HTMLDivElement>(null);
  // Stable, so a re-render while typing does not select the name again.
  // Rename puts the caret after the name, ready to add to it.
  const caretAtEnd = useCallback((input: HTMLInputElement | null) => {
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  }, []);
  // A new Note's or Drawing's name comes filled in and selected, so typing replaces it and Enter keeps it.
  const nameSelected = useCallback((input: HTMLInputElement | null) => {
    input?.focus();
    input?.select();
  }, []);

  // A row selected from outside (put away, launch) shows with its Folders unfolded.
  useLayoutEffect(() => {
    if (selected) setUnfolded((prev) => reveal(prev, selected));
  }, [selected]);

  useLayoutEffect(() => {
    if (moved)
      setUnfolded((prev) => moved.reduce((folds, m) => movedFolds(folds, m.from, m.to), prev));
  }, [moved]);

  // The ref stops a Pane that mounts later (a new Split) from replaying an old signal.
  const seenFold = useRef(fold);
  useLayoutEffect(() => {
    if (!fold || fold === seenFold.current || !tree) return;
    seenFold.current = fold;
    setUnfolded(fold.open ? allFolders(tree) : new Set());
    // A selection inside a Folder would be hidden: it moves to its top-level Folder.
    if (!fold.open && selected?.includes('/')) onSelect(selected.split('/')[0]!);
  }, [fold, tree, selected, onSelect]);

  useLayoutEffect(() => {
    if (draft !== null) setUnfolded((prev) => reveal(prev, draftPath(draft)));
  }, [draft]);

  // A row to rename shows, even inside a folded Folder (a Drawing put away from the board).
  useLayoutEffect(() => {
    if (renaming !== null) setUnfolded((prev) => reveal(prev, renaming));
  }, [renaming]);

  useEffect(() => {
    onUnfolded?.([...unfolded]);
  }, [unfolded, onUnfolded]);

  useEffect(() => {
    // Focus is never lost on put away, nor after a name is typed.
    if (focused && !covered && draft === null && renaming === null) scroller.current?.focus();
  }, [focused, covered, draft, renaming]);

  const rows = useMemo(() => {
    const all = tree ? visibleRows(tree, s.unfolded) : [];
    return draft === null ? all : withDraft(all, draft);
  }, [tree, s.unfolded, draft]);
  const place = useMemo(() => positions(rows), [rows]);
  // Selected rows that left (archived, trashed, folded away, gone outside) leave the Selection; the current row hands it to its neighbour.
  const before = useRef(rows);
  useEffect(() => {
    const prev = before.current;
    before.current = rows;
    if (selected === null) return;
    const next = afterLeaving(prev, rows, selected, paths.length ? paths : [selected]);
    if (next)
      onSelect(
        next.selected,
        next.paths.length > 1 ? { paths: next.paths, anchor: anchor ?? next.selected } : undefined,
      );
  }, [rows, selected, paths, anchor, onSelect]);
  // Every selected row shows selected; on its own the current row does, the first row when none is.
  const chosen = useMemo(() => (paths.length > 1 ? new Set(paths) : null), [paths]);
  const target = draft === null ? (renaming ?? s.selected) : draftPath(draft);
  const index = Math.max(
    0,
    rows.findIndex((row) => row.item.path === target),
  );
  const emptyOpen = (i: number) => {
    const item = rows[i]?.item;
    return (
      item?.kind === 'folder' &&
      item.children.length === 0 &&
      s.unfolded.has(item.path) &&
      item.path !== draft?.parent
    );
  };

  // TanStack Virtual returns fresh functions each render, which the React Compiler cannot memoise; we do not use the compiler.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (emptyOpen(i) ? 2 * ROW : ROW),
    getItemKey: (i) => rows[i]!.item.path,
    paddingStart: header ? 4 : 24,
    // Room below the last row, clear of the window's rounded bottom edge.
    paddingEnd: 96,
  });

  // The current row comes into view when it changes, after an unfold, so "Empty folder" shows, and on Rename, so a row scrolled away comes back.
  // A listing update alone (a Note changed or added outside) leaves the scroll position where it is: the index is read through a ref.
  const shown = rows.length > 0;
  const current = useRef(index);
  useLayoutEffect(() => {
    current.current = index;
  });
  useEffect(() => {
    if (shown) virtualizer.scrollToIndex(current.current);
  }, [virtualizer, shown, target, s.unfolded, renaming, draft]);

  function update(next: Selection) {
    setUnfolded(next.unfolded);
    const all = next.paths ?? [next.selected];
    if (next.selected === s.selected && all.join('\n') === (s.paths ?? [s.selected]).join('\n'))
      return;
    onSelect(
      next.selected,
      all.length > 1 ? { paths: [...all], anchor: next.anchor ?? next.selected } : undefined,
    );
  }
  /** The Selection as keys and clicks see it: with nothing selected, the first row is current. */
  const here = { ...s, selected: rows[index]?.item.path ?? '' };

  /** A right-click selects the row under it as `rightClick` says; null on the space below the rows. */
  function onRightClick(e: MouseEvent) {
    const path = (e.target as Element).closest('[data-path]')?.getAttribute('data-path');
    const row = rows.find((row) => row.item.path === path);
    if (row) update(rightClick(rows, here, row.item.path));
    return row?.item ?? null;
  }

  // The Folder a drag would land in, highlighted; '' is the Notebook root, which has no row.
  const [over, setOver] = useState<string | null>(null);
  const spring = useRef<{ path: string; timer: number } | null>(null);
  const unspring = () => {
    if (spring.current) clearTimeout(spring.current.timer);
    spring.current = null;
  };
  useEffect(() => unspring, []);
  const rowOf = (e: DragEvent) => {
    const path = (e.target as Element).closest('[data-row]')?.getAttribute('data-row');
    return rows.find((row) => row.item.path === path)?.item ?? null;
  };

  /** Dragging a row carries the Selection when the row is in it; a row outside it is selected first. */
  function onDragStart(e: DragEvent) {
    const item = rowOf(e);
    if (!item) return;
    const all = paths.length > 1 ? paths : [s.selected];
    if (!all.includes(item.path)) onSelect(item.path);
    dragging = all.includes(item.path) ? all : [item.path];
    e.dataTransfer.effectAllowed = 'move';
    // Not text/plain, so the Editor does not take the row as text.
    e.dataTransfer.setData(ROWS, '');
  }

  function onDragOver(e: DragEvent) {
    const dragged = ours(e);
    if (!dragged) return;
    const item = rowOf(e);
    if (item?.kind === 'folder' && !s.unfolded.has(item.path)) {
      if (spring.current?.path !== item.path) {
        unspring();
        const path = item.path;
        spring.current = {
          path,
          timer: window.setTimeout(() => setUnfolded((prev) => new Set(prev).add(path)), SPRING),
        };
      }
    } else unspring();
    const to = dropOn(dragged, item);
    setOver(to && to.folder);
    if (!to) return; // refused: the pointer shows it cannot drop
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }

  function onDragLeave(e: DragEvent) {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    unspring();
    setOver(null);
  }

  function onDropRows(e: DragEvent) {
    unspring();
    setOver(null);
    const dragged = ours(e);
    const to = dragged && dropOn(dragged, rowOf(e));
    if (!to) return;
    e.preventDefault();
    onDrop?.(to.paths, to.folder);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
      update(press(rows, here, 'a', { meta: true }));
      return e.preventDefault(); // not the Edit menu's Select All
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const now = performance.now();
    if (now - typed.current.at > TYPING_PAUSE) typed.current.text = '';
    if (e.key.length === 1 && (e.key !== ' ' || typed.current.text)) {
      typed.current = { text: typed.current.text + e.key, at: now };
      onSelect(jump(rows, rows[index]?.item.path ?? '', typed.current.text));
    } else if (e.key === 'Enter' && rows[index] && rows[index].item.kind !== 'folder') {
      onOpen(rows[index].item.path);
    } else if (KEYS.has(e.key)) {
      update(press(rows, here, e.key, { shift: e.shiftKey }));
    } else if (e.key !== ' ') return; // a lone Space does nothing, but must not page-scroll the list
    e.preventDefault();
  }

  const list = (
    <div
      ref={scroller}
      className={`${explorerList} flex-1 min-h-0`}
      role="tree"
      aria-label={label}
      aria-multiselectable
      tabIndex={0}
      aria-activedescendant={rows.length ? `row-${index}` : undefined}
      onKeyDown={onKeyDown}
      {...(onDrop && {
        onDragStart,
        onDragOver,
        onDragLeave,
        onDrop: onDropRows,
        // Esc or a drop anywhere ends the drag.
        onDragEnd: () => (dragging = null),
      })}
    >
      <div className={column} style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map(({ index: i, key, start, size }) => {
          const { item, depth } = rows[i]!;
          if (draft !== null && item.path === draftPath(draft))
            return (
              <div
                key={key}
                className="absolute top-0 inset-x-4"
                style={{ height: size, transform: `translateY(${start}px)` }}
              >
                <Item
                  id={`row-${i}`}
                  role="treeitem"
                  aria-selected
                  aria-level={depth + 1}
                  aria-posinset={place.pos[i]}
                  aria-setsize={place.size[i]}
                >
                  {sidelines(depth)}
                  <ItemMedia aria-hidden="true">
                    {item.kind === 'folder' ? (
                      <ChevronRight size={14} strokeWidth={2} />
                    ) : (
                      <RowIcon item={item} />
                    )}
                  </ItemMedia>
                  <Input
                    className={field}
                    aria-label={`New ${KINDS[item.kind]} name`}
                    defaultValue={item.name}
                    // oxlint-disable-next-line jsx-a11y/no-autofocus -- New Folder puts the cursor in its name
                    autoFocus={item.kind === 'folder'}
                    ref={item.kind === 'folder' ? undefined : nameSelected}
                    onChange={(e) => typeName(e.currentTarget)}
                    onKeyDown={(e) => {
                      e.stopPropagation(); // the row's keys belong to the name, not the Explorer or window
                      const name = e.currentTarget.value.trim();
                      if (e.key === 'Enter' && name) onDraft(name);
                      else if (e.key === 'Escape') onDraft(null);
                    }}
                    onBlur={() => onDraft(null)}
                  />
                </Item>
              </div>
            );
          const open = item.kind === 'folder' && s.unfolded.has(item.path);
          const count = item.kind === 'folder' ? item.children.length : 0;
          // VoiceOver reads the row by this, not as a bare number after the name.
          const spoken = [
            item.name,
            item.kind !== 'folder' && detailOf(item.path),
            action && i === index && action,
            item.kind === 'folder' ? itemCount(count) : `modified ${shortDate(item.modified)}`,
          ]
            .filter(Boolean)
            .join(', ');
          return (
            <div
              key={key}
              className="absolute top-0 inset-x-4"
              style={{ height: size, transform: `translateY(${start}px)` }}
              // A drop on the row, or on its "Empty folder" line, lands by this row.
              data-row={item.path}
            >
              {/* Keys are handled once, on the tree, which points at this row with aria-activedescendant. */}
              {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events */}
              <Item
                id={`row-${i}`}
                tabIndex={-1}
                role="treeitem"
                aria-level={depth + 1}
                aria-posinset={place.pos[i]}
                aria-setsize={place.size[i]}
                aria-label={item.path === renaming ? undefined : spoken}
                aria-selected={chosen ? chosen.has(item.path) : i === index}
                aria-expanded={item.kind === 'folder' ? open : undefined}
                data-path={item.path}
                draggable={!!onDrop && item.path !== renaming}
                className={over === item.path ? 'bg-highlight!' : undefined}
                // ⌘ and ⇧ change the Selection. A plain click on a Folder unfolds or folds it. Clicks on a row being renamed belong to its name field.
                onClick={(e) =>
                  item.path !== renaming &&
                  (e.metaKey || e.shiftKey
                    ? update(click(rows, here, item.path, { meta: e.metaKey, shift: e.shiftKey }))
                    : item.kind === 'folder'
                      ? update(press(rows, { ...s, selected: item.path }, 'Enter'))
                      : onSelect(item.path))
                }
                // A plain double-click: its first click made this the current row, the only one opened.
                onDoubleClick={(e) =>
                  item.path !== renaming &&
                  !e.metaKey &&
                  !e.shiftKey &&
                  item.kind !== 'folder' &&
                  onOpen(item.path)
                }
              >
                {sidelines(depth)}
                <ItemMedia aria-hidden="true">
                  {item.kind !== 'folder' ? (
                    <RowIcon item={item} />
                  ) : open ? (
                    <ChevronDown size={14} strokeWidth={2} />
                  ) : (
                    <ChevronRight size={14} strokeWidth={2} />
                  )}
                </ItemMedia>
                {item.path === renaming ? (
                  <Input
                    className={field}
                    aria-label={`Rename ${item.name}`}
                    defaultValue={item.name}
                    ref={caretAtEnd}
                    onChange={(e) => typeName(e.currentTarget)}
                    onKeyDown={(e) => {
                      e.stopPropagation(); // the row's keys belong to the name, not the Explorer or window
                      const name = e.currentTarget.value.trim();
                      if (e.key === 'Enter') onRename(name && name !== item.name ? name : null);
                      else if (e.key === 'Escape') onRename(null);
                    }}
                    onBlur={() => onRename(null)}
                  />
                ) : (
                  <ItemTitle>{item.name}</ItemTitle>
                )}
                {/* The icon says Drawing; only a Conflicted copy keeps its word. */}
                {item.kind !== 'folder' && conflicted(item.path) && (
                  <ItemDescription>conflicted copy</ItemDescription>
                )}
                {action && i === index && (
                  <span className="row-action flex-none text-graphite text-label">{action}</span>
                )}
                <ItemDescription>
                  {item.kind === 'folder' ? itemCount(count) : shortDate(item.modified)}
                </ItemDescription>
              </Item>
              {emptyOpen(i) && (
                // The Folder's own row already says "empty".
                <Item className={empty} aria-hidden="true">
                  {sidelines(depth + 1)}
                  <ItemMedia />
                  Empty folder
                </Item>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="flex flex-col h-full" inert={covered}>
      {header && (
        // Never scrolls: `overflow-hidden` is what makes it keep the list's gutters.
        <div className={`flex-none overflow-hidden ${gutters}`}>
          <div
            role="toolbar"
            aria-label="Explorer"
            // 25px puts the middle of the first 28px button over the middle of the rows' 14px icons, 39px in.
            className={`${column} flex items-center gap-1 pl-[25px] pr-4 pt-4 pb-1`}
          >
            {header(anyUnfolded(rows, s.unfolded))}
          </div>
        </div>
      )}
      <RowMenu menu={menu} list={scroller} onRightClick={onRightClick}>
        {list}
      </RowMenu>
    </div>
  );
}
