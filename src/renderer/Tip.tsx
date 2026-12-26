import {
  useFormatForAria,
  useFormatForDisplay,
  type RegisterableHotkeyChord,
} from '@tanstack/react-hotkeys';
import { useEffect, useState, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { Kbd } from '@/components/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

type Props = {
  /** The button's name as the tooltip says it. */
  label: string;
  /** The button's Shortcut, when it has one that works right now; VoiceOver reads it from the button at any time. */
  hotkey?: RegisterableHotkeyChord;
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Which edge of the button it lines up with; its middle by default. */
  align?: 'end';
  /** How far from the button it hangs, in pixels, when not the usual 6. */
  sideOffset?: number;
  /** The button. */
  children: ReactElement;
};

/** The tooltip of an icon-only button (DESIGN.md "Tooltip"): its name, then its Shortcut. */
export function Tip({ label, hotkey, side = 'bottom', align, sideOffset, children }: Props) {
  const format = useFormatForDisplay();
  const formatAria = useFormatForAria();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    // Any key or press puts it away. At once and ahead of every other listener: Radix would take an
    // Esc for the tooltip alone, and the Note would need a second one.
    const close = () => flushSync(() => setOpen(false));
    window.addEventListener('keydown', close, true);
    window.addEventListener('pointerdown', close, true);
    return () => {
      window.removeEventListener('keydown', close, true);
      window.removeEventListener('pointerdown', close, true);
    };
  }, [open]);
  return (
    <Tooltip
      open={open}
      // None shows with the mouse button down, as while a Launchbar icon is dragged.
      onOpenChange={(next) => setOpen(next && !document.querySelector(':active'))}
    >
      <TooltipTrigger asChild aria-keyshortcuts={hotkey && formatAria(hotkey)}>
        {children}
      </TooltipTrigger>
      <TooltipContent side={side} align={align} sideOffset={sideOffset}>
        <span className="truncate">{label}</span>
        {hotkey && <Kbd aria-hidden>{format(hotkey, { separatorToken: '' }) as string}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}
