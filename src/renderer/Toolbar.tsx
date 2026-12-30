import { Pencil } from 'lucide-react';
import type { RegisterableHotkeyChord } from '@tanstack/react-hotkeys';
import { createElement, type MouseEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Toggle } from '@/components/ui/toggle';
import { iconOf } from './commands';
import { Tip } from './Tip';

type Props = {
  /** The Note or Todo is in Read mode. */
  read: boolean;
  bookmarked: boolean;
  /** An archived, trashed or locked Note or Todo: it stays in Read mode. */
  readOnly?: boolean;
  /** A Todo shows (spec section 27): sets the toolbar's accessible label. */
  todo?: boolean;
  /** Runs the Command `name` on the Note or Todo. */
  onCommand: (name: string) => void;
  /** The Shortcut of the Command `name`, when it has one that works. */
  shortcutOf: (name: string) => RegisterableHotkeyChord | undefined;
};

// The Left sidebar's hover, so the app has one.
// Pointer events stay on when disabled, so its tooltip still shows.
export const HOVER =
  'text-graphite enabled:hover:bg-code-paper enabled:hover:text-ink disabled:pointer-events-auto';

/** The Toolbar: a column of icons at the Pane's top right, clear of the text, each running a Command. */
export function Toolbar({ read, bookmarked, readOnly, todo, onCommand, shortcutOf }: Props) {
  const button = (
    command: string,
    label: string,
    icon: ReactNode,
    more?: { pressed?: boolean; disabled?: boolean },
  ) => {
    const shared = {
      size: 'icon',
      className: HOVER,
      'aria-label': label,
      disabled: more?.disabled,
      onMouseDown: (e: MouseEvent) => e.preventDefault(), // focus stays in the Note
      onClick: () => onCommand(command),
      children: icon,
    } as const;
    return (
      <Tip label={label} hotkey={more?.disabled ? undefined : shortcutOf(command)} side="left">
        {more?.pressed === undefined ? (
          <Button type="button" {...shared} />
        ) : (
          // The filled icon marks a pressed Toolbar toggle, so it is not lit; hovering still lights it.
          <Toggle
            pressed={more.pressed}
            {...shared}
            className={`${HOVER} aria-pressed:bg-transparent aria-pressed:enabled:hover:bg-code-paper`}
          />
        )}
      </Tip>
    );
  };

  return (
    <div
      className="note-toolbar absolute top-6 flex flex-col gap-1"
      // Just past the column's right edge, or 8px in from the Pane's when the column fills it.
      style={{ right: 'max(8px, (100% - var(--editor-width)) / 2 - 28px)' }}
      role="toolbar"
      aria-label={todo ? 'Todo' : 'Note'}
      aria-orientation="vertical"
    >
      {button(
        'Switch Read mode and Edit mode',
        readOnly ? 'Read mode only' : read ? 'Switch to Edit mode' : 'Switch to Read mode',
        createElement(read ? iconOf('Switch Read mode and Edit mode') : Pencil, ICON),
        { disabled: readOnly },
      )}
      {button(
        'Toggle Bookmark',
        bookmarked ? 'Remove Bookmark' : 'Bookmark',
        createElement(iconOf('Toggle Bookmark'), {
          ...ICON,
          fill: bookmarked ? 'currentColor' : 'none',
        }),
        { pressed: bookmarked },
      )}
    </div>
  );
}

const ICON = { size: 16, strokeWidth: 1.3, 'aria-hidden': true } as const;
