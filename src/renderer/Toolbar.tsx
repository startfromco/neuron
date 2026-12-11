import { BookOpen, Check, Copy, Pencil, Share, Star } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

type Props = {
  /** The Note is in Read mode. */
  read: boolean;
  favourite: boolean;
  /** An archived or trashed Note: it stays in Read mode. */
  readOnly?: boolean;
  /** Runs the Command `name` on the Note. */
  onCommand: (name: string) => void;
  /** The Shortcut of the Command `name` as shown to the user, when it has one. */
  shortcutOf: (name: string) => string | undefined;
};

// The Tab list's hover, so the app has one.
const BUTTON =
  'flex p-1.5 border-none rounded-row bg-transparent text-graphite enabled:hover:bg-code-paper enabled:hover:text-ink disabled:opacity-40';
const TICK = 1000;

/** The Toolbar: a column of icons at the Pane's top right, clear of the text, each running a Command. */
export function Toolbar({ read, favourite, readOnly, onCommand, shortcutOf }: Props) {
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
    return (
      <button
        type="button"
        className={BUTTON}
        aria-label={label}
        aria-pressed={more?.pressed}
        title={key ? `${label} ${key}` : label}
        disabled={more?.disabled}
        onMouseDown={(e) => e.preventDefault()} // focus stays in the Note
        onClick={() => {
          onCommand(command);
          if (command.startsWith('Copy')) setCopied(command);
        }}
      >
        {copied === command ? <Check {...ICON} /> : icon}
      </button>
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
        'Favourite / unfavourite',
        favourite ? 'Unfavourite' : 'Favourite',
        <Star {...ICON} fill={favourite ? 'currentColor' : 'none'} />,
        { pressed: favourite },
      )}
      {button('Copy Markdown', 'Copy Markdown', <Copy {...ICON} />)}
      {button('Copy Path', 'Copy Path', <Share {...ICON} />)}
    </div>
  );
}

const ICON = { size: 16, strokeWidth: 1.3, 'aria-hidden': true } as const;
