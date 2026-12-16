import { BookOpen, Bookmark, Check, Copy, Link, Pencil } from 'lucide-react';
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Toggle } from '@/components/ui/toggle';

type Props = {
  /** The Note is in Read mode. */
  read: boolean;
  bookmarked: boolean;
  /** An archived or trashed Note: it stays in Read mode. */
  readOnly?: boolean;
  /** Runs the Command `name` on the Note. */
  onCommand: (name: string) => void;
  /** The Shortcut of the Command `name` as shown to the user, when it has one. */
  shortcutOf: (name: string) => string | undefined;
};

// The Tab list's hover, so the app has one.
// Pointer events stay on when disabled, so its title still shows.
export const HOVER =
  'text-graphite enabled:hover:bg-code-paper enabled:hover:text-ink disabled:pointer-events-auto';
const TICK = 1000;

/** The Toolbar: a column of icons at the Pane's top right, clear of the text, each running a Command. */
export function Toolbar({ read, bookmarked, readOnly, onCommand, shortcutOf }: Props) {
  /** The copy Command just run, whose icon shows a tick for a second. */
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), TICK);
    return () => clearTimeout(timer);
  }, [copied]);

  const button = (
    command: string,
    label: string,
    icon: ReactNode,
    more?: { pressed?: boolean; disabled?: boolean },
  ) => {
    const key = shortcutOf(command);
    const shared = {
      size: 'icon',
      className: HOVER,
      'aria-label': label,
      title: key ? `${label} ${key}` : label,
      disabled: more?.disabled,
      onMouseDown: (e: MouseEvent) => e.preventDefault(), // focus stays in the Note
      onClick: () => {
        onCommand(command);
        if (command.startsWith('Copy')) setCopied(command);
      },
      children: copied === command ? <Check {...ICON} /> : icon,
    } as const;
    return more?.pressed === undefined ? (
      <Button type="button" {...shared} />
    ) : (
      // The filled icon marks a pressed Toolbar toggle, so it is not lit; hovering still lights it.
      <Toggle
        pressed={more.pressed}
        {...shared}
        className={`${HOVER} aria-pressed:bg-transparent aria-pressed:enabled:hover:bg-code-paper`}
      />
    );
  };

  return (
    <div
      className="note-toolbar absolute top-6 flex flex-col gap-1"
      // Just past the column's right edge, or 8px in from the Pane's when the column fills it.
      style={{ right: 'max(8px, (100% - var(--editor-width)) / 2 - 28px)' }}
      role="toolbar"
      aria-label="Note"
      aria-orientation="vertical"
    >
      {button(
        'Switch Read mode and Edit mode',
        readOnly ? 'Read mode only' : read ? 'Switch to Edit mode' : 'Switch to Read mode',
        read ? <BookOpen {...ICON} /> : <Pencil {...ICON} />,
        { disabled: readOnly },
      )}
      {button(
        'Toggle Bookmark',
        bookmarked ? 'Remove Bookmark' : 'Bookmark',
        <Bookmark {...ICON} fill={bookmarked ? 'currentColor' : 'none'} />,
        { pressed: bookmarked },
      )}
      {button('Copy Markdown', 'Copy Markdown', <Copy {...ICON} />)}
      {button('Copy Path', 'Copy Path', <Link {...ICON} />)}
    </div>
  );
}

const ICON = { size: 16, strokeWidth: 1.3, 'aria-hidden': true } as const;
