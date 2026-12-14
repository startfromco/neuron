// oxlint-disable jsx-a11y/prefer-tag-over-role -- a styled listbox, as in Search
import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { parentOf } from '../shared/notebook';
import { jump, press, type Row } from './explorer';
import { Item, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { RowIcon } from './rowIcon';
import { RowMenu, type Menu } from './RowMenu';
import { column, empty, explorerList } from './ExplorerView';

const TYPING_PAUSE = 1000;
const NONE: ReadonlySet<string> = new Set();

type Props = {
  /** The Favourite Notes, flat and A to Z (`favouriteRows`). */
  rows: Row[];
  /** The selected row's path; the first row when it is not in the list. */
  selected: string | null;
  onSelect: (path: string) => void;
  onOpen: (path: string) => void;
  /** Another View is on top: the list keeps its place but takes no focus. */
  covered: boolean;
  /** Its Pane has focus, so the list may take it. */
  focused: boolean;
  /** The Row menu on a right-click. */
  menu: Menu;
};

/** The Favourites View (spec section 8): the Explorer's column and keys over a flat list, no Folders. */
export function Favourites({ rows, selected, onSelect, onOpen, covered, focused, menu }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const index = Math.max(
    0,
    rows.findIndex((row) => row.item.path === selected),
  );
  const path = rows[index]?.item.path ?? '';

  useEffect(() => {
    if (focused && !covered) list.current?.focus(); // focus is never lost on put away
  }, [covered, focused]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [index, rows]);

  function onKeyDown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const now = performance.now();
    if (now - typed.current.at > TYPING_PAUSE) typed.current.text = '';
    if (e.key.length === 1 && (e.key !== ' ' || typed.current.text)) {
      typed.current = { text: typed.current.text + e.key, at: now };
      onSelect(jump(rows, path, typed.current.text));
    } else if (e.key === 'Enter' && path) onOpen(path);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown')
      onSelect(press(rows, { selected: path, unfolded: NONE }, e.key).selected);
    // No Folders to fold; a lone Space does nothing, but must not page-scroll the list.
    else if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== ' ') return;
    e.preventDefault();
  }

  /** A right-click selects the row under it; null on the space below the rows. */
  function onRightClick(e: MouseEvent) {
    const path = (e.target as Element).closest('[data-path]')?.getAttribute('data-path');
    const row = rows.find((row) => row.item.path === path);
    if (row) onSelect(row.item.path);
    return row?.item ?? null;
  }

  return (
    <RowMenu menu={menu} list={list} onRightClick={onRightClick}>
      <div
        ref={list}
        // The Explorer's column over the Explorer, its rows in flow rather than virtualised.
        className={`${explorerList} favourites absolute inset-0 bg-paper`}
        role="listbox"
        aria-label="Favourites"
        tabIndex={0}
        inert={covered}
        aria-activedescendant={rows.length ? `favourite-${index}` : undefined}
        onKeyDown={onKeyDown}
      >
        {/* shortcut: not virtualised like the Explorer; fine for hundreds of Favourites, virtualise if Notebooks favourite thousands. */}
        <div className={`${column} px-4 pt-6 pb-24`}>
          {rows.map(({ item }, i) => (
            // Keys are handled once, on the list, which points at this row with aria-activedescendant.
            // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
            <Item
              key={item.path}
              id={`favourite-${i}`}
              role="option"
              aria-selected={i === index}
              tabIndex={-1}
              data-path={item.path}
              onClick={() => onSelect(item.path)}
              onDoubleClick={() => onOpen(item.path)}
            >
              <ItemMedia aria-hidden="true">
                <RowIcon item={item} />
              </ItemMedia>
              <ItemTitle>{item.name}</ItemTitle>
              <ItemDescription>{parentOf(item.path)}</ItemDescription>
            </Item>
          ))}
          {!rows.length && (
            <Item className={`${empty} justify-center`}>
              No Favourites. Star a Note to list it here.
            </Item>
          )}
        </div>
      </div>
    </RowMenu>
  );
}
