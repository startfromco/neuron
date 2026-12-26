/** The Right sidebar (GLOSSARY.md, spec section 7) and the window's top right corner, which lies over it. */
import type { RegisterableHotkeyChord } from '@tanstack/react-hotkeys';
import { Separator } from '@/components/ui/separator';
import { iconOf } from './commands';
import { Avatar, Notebooks } from './Notebooks';
import { PlaceRow, SidebarIcon, SidebarPanel, type Sidebar } from './SidebarPanel';
import { Tip } from './Tip';

export function RightSidebar({
  bar,
  notebook,
  avatar,
  onOpenNotebook,
  settingsShowing,
  onSettings,
}: {
  bar: Sidebar;
  /** The Notebook's name. */
  notebook: string;
  /** The Avatar Setting; empty shows the name's first letter. */
  avatar: string;
  onOpenNotebook: () => void;
  /** Settings is the View in the focused Pane. */
  settingsShowing: boolean;
  onSettings: () => void;
}) {
  return (
    <SidebarPanel bar={bar} as="aside" label="Right sidebar">
      <Notebooks bar={bar} notebook={notebook} avatar={avatar} onOpen={onOpenNotebook} />
      {/* Then the calendar and the Scheduled tasks (#247), whose list alone scrolls. */}
      <div className="flex-1 min-h-0 flex flex-col" />
      <Separator className="my-2" />
      <PlaceRow
        icon={iconOf('Settings')}
        name="Settings"
        lit={settingsShowing}
        // Out of reach of Tab while it cannot be seen.
        tabIndex={bar.visible ? 0 : -1}
        onClick={() => {
          onSettings();
          bar.hide();
        }}
      />
    </SidebarPanel>
  );
}

/** What the corner takes of the window's width: its 12px margin, the Avatar, 8px and the icon. */
export const CORNER = 12 + 24 + 8 + 28;

/**
 * The sidebar's icon, then the Avatar: drawn once, over the Launchbar and the panel alike, so they stay on
 * the same pixels whether the Right sidebar is hidden, floating or shown.
 */
export function RightCorner({
  bar,
  hotkey,
  onToggle,
  notebook,
  avatar,
}: {
  bar: Sidebar;
  /** The Shortcut of Show / hide Right sidebar, when it works right now. */
  hotkey: RegisterableHotkeyChord | undefined;
  onToggle: () => void;
  /** The Notebook's name. */
  notebook: string;
  /** The Avatar Setting; empty shows the name's first letter. */
  avatar: string;
}) {
  return (
    <div
      className="fixed top-1.5 right-3 z-40 flex items-center gap-2 [-webkit-app-region:no-drag]"
      {...bar.over}
    >
      <SidebarIcon bar={bar} name="Show / hide Right sidebar" hotkey={hotkey} onPress={onToggle} />
      {/* A mark, not a button: it names the Notebook. Its tooltip ends where it does. */}
      <Tip label={notebook} align="end" sideOffset={4}>
        <Avatar
          name={notebook}
          avatar={avatar}
          className="size-6 bg-highlight"
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- letters drawn as a picture; there is no image file
          role="img"
          aria-label={`Notebook ${notebook}`}
        />
      </Tip>
    </div>
  );
}
