/**
 * What the Left and the Right sidebar share (spec section 7): showing, floating in at the window's
 * edge and lingering, the drag of the inner edge, and how the two fit in the window beside the Panes.
 */
import type { LucideIcon } from 'lucide-react';
import type { RegisterableHotkeyChord } from '@tanstack/react-hotkeys';
import {
  createElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Button } from '@/components/ui/button';
import { Toggle } from '@/components/ui/toggle';
import { DEFAULTS, type Settings } from '../shared/settings';
import { iconOf } from './commands';
import {
  fitSidebars,
  HOLD,
  isDrag,
  SIDEBAR_CHROME,
  widthAfterDrag,
  widthToSave,
  type Fit,
  type Side,
} from './sidebar';
import { Tip } from './Tip';

/** The Settings that keep each sidebar. */
const KEYS = {
  left: { shown: 'pinTabs', width: 'tabListWidth' },
  right: { shown: 'showRightSidebar', width: 'rightSidebarWidth' },
} as const;
/** Where each one's parts sit: the strip at the window's edge, the panel, and the strip on its inner edge. */
const PLACE = {
  left: { edge: 'left-0', panel: 'left-1', resize: '-right-[5px]' },
  right: { edge: 'right-0', panel: 'right-1', resize: '-left-[5px]' },
} as const;
type Save = (
  changes: Partial<Settings> | ((latest: Settings) => Partial<Settings>),
) => Promise<unknown>;

/** Every icon of the window's chrome is Lucide's, at one size and weight. */
export const ICON = { size: 16, strokeWidth: 1.5, 'aria-hidden': true } as const;
/** A click with this on the press leaves focus where it is: in the Pane. */
export const keepFocus = (e: MouseEvent) => e.preventDefault();

/** Follows a drag begun on `e`'s element, the pointer held to it: `move` hears each move, `end` the release. */
export function trackDrag(
  e: PointerEvent<HTMLElement>,
  move: (ev: globalThis.PointerEvent) => void,
  end: () => void,
) {
  e.preventDefault();
  const strip = e.currentTarget;
  strip.setPointerCapture(e.pointerId);
  strip.addEventListener('pointermove', move);
  strip.addEventListener(
    'lostpointercapture',
    () => {
      strip.removeEventListener('pointermove', move);
      end();
    },
    { once: true },
  );
}

const onResize = (changed: () => void) => {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
};
/** The window's width in the page's pixels, so at any Zoom. */
export const useWindowWidth = () => useSyncExternalStore(onResize, () => window.innerWidth);

/** Both sidebars, as `settings` keep them, fitted in the window. */
export function useSidebars(settings: Settings, save: Save) {
  const room = useWindowWidth();
  /** Each one's width while its edge is dragged; then the Setting takes over. */
  const [dragged, setDragged] = useState<Record<Side, number | null>>({ left: null, right: null });
  const wanted = (side: Side) => ({
    width: dragged[side] ?? settings[KEYS[side].width],
    shown: settings[KEYS[side].shown],
  });
  const fit = fitSidebars(room, wanted('left'), wanted('right'));
  const of = (side: Side) => ({
    side,
    shown: settings[KEYS[side].shown],
    fit: fit[side],
    dragging: dragged[side] !== null,
    setDragged: (width: number | null) => setDragged((d) => ({ ...d, [side]: width })),
    save,
  });
  return { left: useSidebar(of('left')), right: useSidebar(of('right')) };
}

/** One sidebar as the window draws and drives it. */
export type Sidebar = ReturnType<typeof useSidebar>;

function useSidebar({
  side,
  shown,
  fit: { width, column, max },
  dragging,
  setDragged,
  save,
}: {
  side: Side;
  shown: boolean;
  fit: Fit;
  dragging: boolean;
  setDragged: (width: number | null) => void;
  save: Save;
}) {
  const panel = useRef<HTMLElement>(null);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latestDrag = useRef(0);
  // Without a column it floats in while the pointer is at its edge or over it.
  const [up, setUp] = useState(false);
  // Showing it ends what the pointer called up, so hiding it, by whatever means, hides it even with the
  // pointer on it or its icon. Shown in a window with no room for its column, it floats in instead.
  const [was, setWas] = useState({ shown, column });
  if (was.shown !== shown || was.column !== column) {
    setWas({ shown, column });
    setUp(was.shown !== shown && shown && !column);
  }
  const visible = up || dragging || column;

  // Focus never stays in one that hides: it goes back where it came from.
  const cameFrom = useRef<Element | null>(null);
  useEffect(() => {
    if (visible || !panel.current?.contains(document.activeElement)) return;
    if (cameFrom.current instanceof HTMLElement && cameFrom.current.isConnected)
      cameFrom.current.focus();
    else (document.activeElement as HTMLElement).blur();
  }, [visible]);

  const hide = useCallback(() => setUp(false), []);
  const stay = () => clearTimeout(leaving.current);
  const onMouseEnter = () => {
    stay();
    // In its column already: counted then, the pointer would keep it floating once hidden.
    if (!column) setUp(true);
  };
  const onMouseLeave = () => {
    leaving.current = setTimeout(() => setUp(false), HOLD);
  };

  return {
    side,
    shown,
    visible,
    column,
    width,
    /** Where what sits beside it starts, from the window's edge: past its column, if it has one. */
    beside: column ? width + SIDEBAR_CHROME : 0,
    hide,
    /** What its Command does: one that has no room and is not on screen floats in, its Setting as it is. */
    toggle: () => {
      if (shown && !visible) setUp(true);
      else void save((s) => ({ [KEYS[side].shown]: !s[KEYS[side].shown] }));
    },
    /** For the panel. */
    panel: {
      ref: panel,
      onMouseEnter,
      onMouseLeave,
      // It never takes focus from a click: not from its headings or the empty space either.
      onMouseDown: keepFocus,
      onFocus: (e: { currentTarget: Element; relatedTarget: EventTarget | null }) => {
        const from = e.relatedTarget;
        if (from instanceof Element && !e.currentTarget.contains(from)) cameFrom.current = from;
      },
    },
    /** For what lies over the panel but outside it, as its icon does: the pointer there keeps a floating one shown, and does not call up a hidden one. A click there takes no focus. */
    over: { onMouseEnter: stay, onMouseLeave, onMouseDown: keepFocus },
    /** For the strip at the window's edge that calls it up. */
    edge: {
      onMouseEnter: (e: MouseEvent) => {
        // Only a pointer that moves here calls it up. One that came from the sidebar, which overlaps the edge,
        // is over a floating one still or had it hidden from under it; one that came from the body had what
        // covered the edge, as the palette does, close under it.
        const from = e.relatedTarget;
        if (from instanceof Node && panel.current?.contains(from)) return stay();
        // Text is selected toward the right edge: with the button down the pointer is not asking for the sidebar.
        if (side === 'right' && e.buttons) return;
        if (e.nativeEvent.relatedTarget !== document.body) onMouseEnter();
      },
      onMouseLeave,
    },
    /** For the strip on its inner edge: dragged it sets the width, saved when the drag ends; a double-click resets it. */
    resize: {
      onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
        // From the width it shows, which shown in a narrow window is less than the Setting. Whole
        // pixels, as a drag ends on, so one that comes back to where it started saves nothing.
        const from = Math.round(width);
        const drag = ++latestDrag.current;
        const done = () => drag === latestDrag.current && setDragged(null);
        let last = from;
        let moved = false;
        setDragged(from);
        trackDrag(
          e,
          (ev) => {
            // A click, as each half of a double-click is, may jitter a pixel or two: that is no drag.
            moved ||= isDrag(ev.clientX - e.clientX);
            if (moved) setDragged((last = widthAfterDrag(side, from, ev.clientX - e.clientX, max)));
          },
          () => {
            if (!moved || last === from) return done();
            // Held until the save lands, so the panel does not flick back to the old width; a newer
            // drag's width is its own to let go.
            void save((s) => ({
              [KEYS[side].width]: widthToSave(s[KEYS[side].width], from, last),
            })).finally(done);
          },
        );
      },
      onDoubleClick: () => void save({ [KEYS[side].width]: DEFAULTS[KEYS[side].width] }),
    },
  };
}

/** The strip at the window's edge: the pointer here calls the sidebar up. */
export const SidebarEdge = ({ bar }: { bar: Sidebar }) => (
  <div className={`absolute inset-y-0 w-2 ${PLACE[bar.side].edge}`} {...bar.edge} />
);

/**
 * The panel: 4px in from the window's edges, in the window's own paper with a 1px rule and 8px corners,
 * over the Launchbar; floating, the Float shadow too.
 */
export function SidebarPanel({
  bar,
  as: Panel,
  label,
  style,
  children,
}: {
  bar: Sidebar;
  as: 'nav' | 'aside';
  label: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <Panel
      // Hidden by opacity, not unmounted, so VoiceOver can still reach what it holds.
      className={`fixed top-1 bottom-1 ${PLACE[bar.side].panel} z-30 px-2 pt-10 pb-2 [-webkit-app-region:no-drag] flex flex-col text-small bg-paper border border-solid border-rule rounded-float ${bar.column ? '' : 'shadow-float'} ${
        bar.visible ? '' : 'opacity-0 pointer-events-none'
      }`}
      style={{ width: bar.width, ...style }}
      aria-label={label}
      {...bar.panel}
    >
      {/* The inner edge, dragged to set the width as the line between Panes is; a double-click resets it. */}
      <div
        className={`absolute inset-y-0 ${PLACE[bar.side].resize} z-10 w-[9px] cursor-col-resize touch-none`}
        {...bar.resize}
      />
      {children}
    </Panel>
  );
}

/** The heading of a part of a sidebar. */
export const SidebarHeading = ({ id, children }: { id: string; children: ReactNode }) => (
  <h2
    id={id}
    className="shrink-0 mt-1 mx-0 mb-1.5 px-1 truncate text-pencil text-label font-semibold"
  >
    {children}
  </h2>
);

/** The icon that shows and hides the sidebar, by its Command's `name`: the same in both states, with no square behind it. */
export function SidebarIcon({
  bar,
  name,
  hotkey,
  onPress,
  className = '',
  ...props
}: {
  bar: Sidebar;
  name: string;
  hotkey: RegisterableHotkeyChord | undefined;
  onPress: () => void;
  className?: string;
  style?: CSSProperties;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onMouseDown?: (e: MouseEvent) => void;
}) {
  return (
    <Tip label={name} hotkey={hotkey}>
      <Toggle
        size="icon"
        className={`text-graphite hover:text-ink aria-pressed:bg-transparent aria-pressed:text-graphite aria-pressed:hover:text-ink [-webkit-app-region:no-drag] ${className}`}
        aria-label={name}
        pressed={bar.shown}
        tabIndex={-1}
        onMouseDown={keepFocus}
        onPressedChange={onPress}
        {...props}
      >
        {createElement(iconOf(name), ICON)}
      </Toggle>
    </Tip>
  );
}

/** A row of a sidebar: a 24px slot for its `mark`, then its words. `lit` while it is the one showing. */
export function SidebarRow({
  mark,
  lit,
  children,
  ...props
}: { mark: ReactNode; lit: boolean } & Omit<ComponentProps<typeof Button>, 'className'>) {
  return (
    <Button
      className={`w-full justify-start gap-2 px-1 py-[3px] text-left rounded-row ${
        lit ? 'bg-highlight text-ink' : 'group/place text-pencil hover:bg-code-paper hover:text-ink'
      }`}
      aria-current={lit ? 'page' : undefined}
      onMouseDown={keepFocus}
      {...props}
    >
      <span className="w-6 shrink-0 flex text-graphite group-hover/place:text-ink">{mark}</span>
      {children}
    </Button>
  );
}

/** A row at a sidebar's bottom that shows a View: Attachments, Archive and Trash on the left, Settings on the right. `lit` while its View shows. */
export function PlaceRow({
  icon: Icon,
  name,
  lit,
  tabIndex,
  onClick,
}: {
  icon: LucideIcon;
  name: string;
  lit: boolean;
  tabIndex: number;
  onClick: () => void;
}) {
  return (
    <SidebarRow mark={<Icon {...ICON} />} lit={lit} tabIndex={tabIndex} onClick={onClick}>
      {name}
    </SidebarRow>
  );
}
