import { createElement } from 'react';
import type { RegisterableHotkeyChord } from '@tanstack/react-hotkeys';
import type { MenuState } from './RowMenu';
import { RightClickMenu } from './TaskMenu';
import { fileIcon } from './rowIcon';
import { Tip } from './Tip';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Finds the file an Attachment's name shows: its path, null when there is none, undefined until the Notebook's files are read. */
export type FindFile = (name: string) => string | null | undefined;

type Props = {
  names: readonly string[];
  findFile: FindFile;
  /** The Command that takes an Attachment off its Task, once `aim` has made it the current one; left out where nothing can change. */
  removal?: {
    aim: (name: string) => void;
    hotkey: RegisterableHotkeyChord | undefined;
    run: () => void;
  };
  /** Left out in the Peek, which takes no keys. */
  menu?: MenuState;
};

/**
 * A Task's Attachments (DESIGN.md "Task list"): a chip each, with the icon of its kind and its name.
 * A click opens the file as the Attachments View does. One whose file is not in the Notebook is
 * dashed, and opens nothing.
 */
export function AttachmentChips({ names, findFile, removal, menu }: Props) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-ui text-label leading-normal">
      {names.map((name) => {
        const path = findFile(name);
        const missing = path === null;
        const chip = (
          <Button
            type="button"
            className={cn(
              'h-[22px] max-w-[200px] min-w-0 shrink justify-start gap-[5px] rounded-row px-[7px] text-pencil',
              missing
                ? 'border border-dashed border-field px-1.5 text-graphite'
                : 'bg-chip group-data-dragging/task:bg-chip-lifted',
            )}
            data-attachment={name}
            aria-disabled={missing || undefined}
            aria-keyshortcuts={removal && 'Backspace'}
            tabIndex={menu ? undefined : -1}
            onClick={() => path && void window.neuron.openAttachment(path)}
            onKeyDown={(e) => {
              if ((e.key !== 'Backspace' && e.key !== 'Delete') || !removal) return;
              if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
              e.preventDefault();
              removal.aim(name);
              removal.run();
            }}
          >
            {createElement(fileIcon(name), { size: 12, strokeWidth: 2, 'aria-hidden': true })}
            <span className="truncate">{name}</span>
          </Button>
        );
        const tip = (
          <Tip label={missing ? `No file called “${name}”` : name} side="bottom">
            {chip}
          </Tip>
        );
        if (!removal || !menu)
          return (
            <span key={name} className="contents">
              {tip}
            </span>
          );
        return (
          <RightClickMenu
            key={name}
            menu={menu}
            onOpen={() => removal.aim(name)}
            entries={() => [
              { label: 'Remove attachment', hotkey: removal.hotkey, run: removal.run },
            ]}
          >
            {/* The menu's own box: a tooltip's trigger and a menu's cannot share the button. */}
            <span className="flex max-w-full min-w-0">{tip}</span>
          </RightClickMenu>
        );
      })}
    </div>
  );
}
