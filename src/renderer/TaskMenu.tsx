import { Ellipsis } from 'lucide-react';
import { useEffect, useRef, type ReactElement } from 'react';
import { Entries, pickByKey, type MenuEntry } from './RowMenu';
import { Tip } from './Tip';
import { Button } from '@/components/ui/button';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** What a menu in the Task list tells the window, and is told: whether ⌘ is held, and word of it opening and closing. */
export type MenuState = { held: boolean; onOpenChange: (open: boolean) => void };

/** What both ways into a menu share: the picked entry's turn, and word of the menu closing. */
function useMenu({ onOpenChange }: MenuState, onOpen?: () => void) {
  const open = useRef(false);
  // A Task deleted from its own menu, or gone in a reload, takes the menu with it before it can say
  // it closed; said here instead, or the window's Shortcuts would stay off for good.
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

type Props = {
  /** Read while the menu is open. */
  entries: () => MenuEntry[];
  menu: MenuState;
  /** The menu is about to open. */
  onOpen?: () => void;
};

/** The menu a right-click on `children` opens. None of it while `disabled`. */
export function RightClickMenu({
  entries,
  menu,
  onOpen,
  disabled,
  children,
}: Props & { disabled?: boolean; children: ReactElement }) {
  const { pick, onOpenChange, onCloseAutoFocus } = useMenu(menu, onOpen);
  return (
    <ContextMenu onOpenChange={onOpenChange}>
      <ContextMenuTrigger
        asChild
        disabled={disabled}
        // React hands on a right-click in what floats out of `children` (the picker, the dots' menu).
        onContextMenu={(e) => {
          if (!e.currentTarget.contains(e.target as Node)) e.preventDefault();
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        onKeyDownCapture={(e) => pickByKey(e, entries())}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <Entries entries={entries} held={menu.held} pick={pick} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The three dots at a Task's right edge, which open the same menu (DESIGN.md "Task list"). */
export function DotsMenu({
  entries,
  menu,
  onOpen,
  label,
  className,
}: Props & { label: string; className?: string }) {
  const { pick, onOpenChange, onCloseAutoFocus } = useMenu(menu, onOpen);
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <Tip label="More" side="bottom">
        <DropdownMenuTrigger asChild>
          <Button type="button" size="corner" className={className} aria-label={label}>
            <Ellipsis size={14} strokeWidth={1.3} aria-hidden />
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent
        onKeyDownCapture={(e) => pickByKey(e, entries())}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <Entries as={DropdownMenuItem} entries={entries} held={menu.held} pick={pick} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
