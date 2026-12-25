import type * as React from 'react';
import { cn } from '@/lib/utils';
import { ContextMenu as ContextMenuPrimitive } from 'radix-ui';

// The Row menu: a float at the pointer, sheet, a rule edge, 8px corners, the quiet float shadow,
// rows as the palette's. No motion: it appears and goes at once.
function ContextMenu(props: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />;
}

function ContextMenuTrigger(props: React.ComponentProps<typeof ContextMenuPrimitive.Trigger>) {
  return <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />;
}

function ContextMenuContent({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Content>) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        data-slot="context-menu-content"
        className={cn(
          'z-50 box-border min-w-48 max-h-(--radix-context-menu-content-available-height) overflow-y-auto p-1.5 border border-rule rounded-float bg-sheet text-ink shadow-float outline-none',
          className,
        )}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  );
}

function ContextMenuItem({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item>) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      className={cn(
        'flex cursor-default items-baseline gap-2.5 rounded-row px-2 py-[5px] outline-none select-none data-highlighted:bg-highlight',
        className,
      )}
      {...props}
    />
  );
}

export { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem };
