import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type RefObject,
} from 'react';
import {
  formatForAria,
  useFormatForDisplay,
  type RegisterableHotkeyChord,
} from '@tanstack/react-hotkeys';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import type { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Kbd } from '@/components/ui/kbd';
import { cn } from '@/lib/utils';
import type { Item } from '../shared/notebook';
import { menuKey, rowMenu } from './explorer';
import type { View } from './navigation';

/** A Row menu entry: its words, its Shortcut as bound when it works right now, and its Command. */
export type MenuEntry = { label: string; hotkey?: RegisterableHotkeyChord; run: () => void };

/** What a menu tells the window, and is told: whether ⌘ is held (its entries show their Shortcuts), and word of it opening and closing. */
export type MenuState = { held: boolean; onOpenChange: (open: boolean) => void };

/** What every menu shares: the picked entry's turn, and word of the menu closing. */
export function useMenu({ onOpenChange }: MenuState, onOpen?: () => void) {
  const open = useRef(false);
  // A Task deleted from its own menu, or a list that goes (the Trash emptied on disk), takes the menu
  // with it before it can say it closed; said here instead, or the window's Shortcuts would stay off.
  useEffect(
    () => () => {
      if (open.current) onOpenChange(false);
    },
    [onOpenChange],
  );
  /** Runs once the menu has closed: until then its focus trap would pull the focus back. */
  const picked = useRef<(() => void) | null>(null);
  return {
    pick: (run: () => void) => void (picked.current = run),
    onOpenChange: (next: boolean) => {
      if (next) onOpen?.();
      open.current = next;
      onOpenChange(next);
    },
    onCloseAutoFocus: (e: Event) => {
      const run = picked.current;
      if (!run) return; // put away: the focus goes back to where it was
      picked.current = null;
      e.preventDefault();
      run();
    },
  };
}

/**
 * What a list needs for its Row menu: its View, and the entries for what was right-clicked, read
 * once the Selection follows.
 */
export type Menu = MenuState & {
  view: View;
  entries: (clicked: Item | null) => MenuEntry[];
};

/** The open menu's entries, read once it opens. `as` is the row of the menu they are in. */
export function Entries({
  entries: read,
  held,
  pick,
  as: MenuItem = ContextMenuItem,
}: {
  entries: () => MenuEntry[];
  held: boolean;
  pick: (run: () => void) => void;
  as?: typeof ContextMenuItem | typeof DropdownMenuItem;
}) {
  const format = useFormatForDisplay();
  return read().map((e, i) => (
    <MenuItem
      key={e.label}
      data-entry={i}
      // Not the hook's formatter: it drops a Shortcut whose global binding is off while the menu
      // is open, but the menu runs its entries' Shortcuts itself. Neuron runs on a Mac only.
      aria-keyshortcuts={formatForAria(e.hotkey, { platform: 'mac' })}
      onSelect={() => pick(e.run)}
    >
      <span className="truncate">{e.label}</span>
      {/* Drawn only while ⌘ is held, but its room is kept so the menu never changes width. */}
      {e.hotkey && (
        <Kbd aria-hidden className={cn('ml-auto self-center', !held && 'invisible')}>
          {format(e.hotkey, { separatorToken: '' }) as string}
        </Kbd>
      )}
    </MenuItem>
  ));
}

/**
 * A key pressed in an open menu of `entries`, heard on its content, which has focus straight after a
 * right-click, not only once an entry does. Capture, before the highlighted entry takes Enter:
 * ⌘Enter is a Shortcut, never a pick. An entry's Shortcut picks it as a click would; other keys with
 * a modifier stop here, still free for the app menu (⌘Q, ⌘H).
 */
export function pickByKey(e: KeyboardEvent<HTMLElement>, entries: MenuEntry[]) {
  const hit = menuKey(e.nativeEvent, entries);
  if (hit === undefined) return;
  e.stopPropagation();
  if (!hit) return;
  e.preventDefault();
  const i = entries.indexOf(hit);
  e.currentTarget.querySelector<HTMLElement>(`[data-entry="${i}"]`)?.click();
}

/**
 * The Row menu (spec section 8) around a list. `onRightClick` selects as a right-click does and
 * says what was clicked: a row's item, or null for the space below the rows.
 */
export function RowMenu({
  menu,
  list,
  onRightClick,
  children,
}: {
  menu: Menu;
  list: RefObject<HTMLElement | null>;
  onRightClick: (e: MouseEvent) => Item | null;
  children: ReactElement;
}) {
  const [clicked, setClicked] = useState<Item | null>(null);
  const { pick, onOpenChange, onCloseAutoFocus } = useMenu(menu);
  return (
    <ContextMenu onOpenChange={onOpenChange}>
      <ContextMenuTrigger
        asChild
        onContextMenu={(e) => {
          const item = onRightClick(e);
          // Nothing could apply here: no menu at all, rather than an empty one.
          if (!rowMenu(item, menu.view, () => true).length) return e.preventDefault();
          setClicked(item);
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        onKeyDownCapture={(e) => pickByKey(e, menu.entries(clicked))}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onCloseAutoFocus(e);
          // Back to the list, unless the Command put focus somewhere (a name field, the Editor).
          if (document.activeElement === document.body) list.current?.focus();
        }}
      >
        <Entries entries={() => menu.entries(clicked)} held={menu.held} pick={pick} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
