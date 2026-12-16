import { useRef, useState, type MouseEvent, type ReactElement, type RefObject } from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { Kbd } from '@/components/ui/kbd';
import type { Item } from '../shared/notebook';
import { rowMenu } from './explorer';
import type { View } from './navigation';

/** A Row menu entry as shown: its words, its Shortcut as the palette writes it, and its Command. */
export type MenuEntry = { label: string; shortcut?: string; run: () => void };

/** What a list needs for its Row menu: its View, and the entries for what was right-clicked, read once the Selection follows. */
export type Menu = { view: View; entries: (clicked: Item | null) => MenuEntry[] };

function Entries({
  entries,
  pick,
}: {
  entries: () => MenuEntry[];
  pick: (run: () => void) => void;
}) {
  return entries().map((e) => (
    <ContextMenuItem key={e.label} onSelect={() => pick(e.run)}>
      <span className="truncate">{e.label}</span>
      {e.shortcut && <Kbd className="ml-auto self-center">{e.shortcut}</Kbd>}
    </ContextMenuItem>
  ));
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
  // The picked entry runs once the menu has closed: its focus trap would pull focus back from a name field.
  const picked = useRef<(() => void) | null>(null);
  return (
    <ContextMenu>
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
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          picked.current?.();
          picked.current = null;
          // Back to the list, unless the Command put focus somewhere (a name field, the Editor).
          if (document.activeElement === document.body) list.current?.focus();
        }}
      >
        <Entries entries={() => menu.entries(clicked)} pick={(run) => (picked.current = run)} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
