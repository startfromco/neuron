import type * as React from 'react';
import { cn } from '@/lib/utils';
import { Tooltip as TooltipPrimitive } from 'radix-ui';

/** How long the pointer rests on a button before its tooltip shows; the next one along shows at once. */
const REST = 400;

// The pointer cannot rest on a tooltip: it goes as soon as the pointer leaves its button.
function TooltipProvider(props: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return <TooltipPrimitive.Provider delayDuration={REST} disableHoverableContent {...props} />;
}

function Tooltip(props: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root {...props} />;
}

// No `data-slot`: with `asChild` it would take the place of the button's own.
function TooltipTrigger(props: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger {...props} />;
}

// A small float by its button: sheet, a rule edge, 6px corners, the quiet float shadow. No arrow, no motion.
function TooltipContent({
  className,
  sideOffset = 6,
  collisionPadding = 8,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip"
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'pointer-events-none box-border z-50 flex min-h-7 max-w-80 items-center gap-2 px-2 py-1 border border-solid border-rule rounded-row bg-sheet text-ink text-label shadow-float select-none has-data-[slot=kbd]:pr-1',
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
