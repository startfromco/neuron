import { useEffect, useState, type ComponentProps } from 'react';
import { cn } from '@/lib/utils';
import { Dialog as DialogPrimitive } from 'radix-ui';

// A modal sheet: the page behind takes no pointer, focus or VoiceOver while it is open. No motion. Dimmed only when `dim` is set (Onboarding), so the window behind reads as out of reach; blurred only when `blur` is (the Command palette), unless the Mac reduces transparency.
function Dialog(props: ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogContent({
  className,
  dim,
  blur,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content> & { dim?: boolean; blur?: boolean }) {
  // Read while rendering, before the sheet takes focus; closing returns focus exactly here, without
  // a scroll, so Radix's own return (which scrolls) is off.
  const [before] = useState(() => document.activeElement);
  useEffect(() => () => (before as HTMLElement | null)?.focus?.({ preventScroll: true }), [before]);
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        data-slot="dialog-overlay"
        className={cn(
          'fixed inset-0 z-50',
          dim && 'bg-[rgb(0_0_0/0.24)]',
          blur && '[@media(prefers-reduced-transparency:no-preference)]:backdrop-blur-[8px]',
        )}
      />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          'fixed left-1/2 z-50 -translate-x-1/2 border border-rule bg-sheet text-ink outline-none',
          className,
        )}
        onCloseAutoFocus={(e) => e.preventDefault()}
        {...props}
      />
    </DialogPrimitive.Portal>
  );
}

function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={cn(className)} {...props} />;
}

export { Dialog, DialogContent, DialogTitle };
