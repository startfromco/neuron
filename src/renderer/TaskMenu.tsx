import { Ellipsis } from 'lucide-react';
import type { ReactElement } from 'react';
import { Entries, pickByKey, useMenu, type MenuEntry, type MenuState } from './RowMenu';
import { Tip } from './Tip';
import { Button } from '@/components/ui/button';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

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
