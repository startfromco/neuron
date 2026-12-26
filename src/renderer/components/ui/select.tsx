import type * as React from 'react';
import { cn } from '@/lib/utils';
import { Select as SelectPrimitive } from 'radix-ui';
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from 'lucide-react';

/**
 * The field's twin for a choice, and the box every dropdown opens from: the same 240 by 28px, what
 * it holds cut with an ellipsis, a graphite chevron on the right. Focus turns the edge ink and, with
 * no caret, keeps the ring.
 */
const CHOICE_TRIGGER =
  'relative box-border block h-7 w-(--container-field) min-w-0 py-1 pr-6 pl-1.5 border border-field rounded-field bg-sheet text-left text-ink [font:inherit] focus:border-focus disabled:cursor-not-allowed disabled:opacity-50 data-placeholder:text-graphite';
const CHOICE_CHEVRON =
  'pointer-events-none absolute top-1/2 right-1.5 size-4 -translate-y-1/2 text-graphite';
/** A dropdown's row: the Row menu's, with room on the right for the tick of the one chosen. */
const CHOICE_ROW = 'flex cursor-default items-center gap-2.5 rounded-row px-2 py-[5px]';
const CHOICE_TICK = 'size-4 shrink-0 text-pencil';
const SCROLL = 'flex h-6 shrink-0 cursor-default items-center justify-center text-graphite';

function Select(props: React.ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />;
}

function SelectValue(props: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

function SelectTrigger({
  className,
  children,
  onPointerDown,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(CHOICE_TRIGGER, className)}
      // Radix opens on a press and knows only its own `disabled`, not that of a fieldset around it.
      onPointerDown={(e) => {
        if (e.currentTarget.matches(':disabled')) e.preventDefault();
        onPointerDown?.(e);
      }}
      {...props}
    >
      <span className="block truncate">{children}</span>
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon aria-hidden="true" className={CHOICE_CHEVRON} />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

// A float under its trigger and as wide: sheet, a rule edge, 8px corners, the quiet float shadow. No motion.
function SelectContent({
  className,
  children,
  position = 'popper',
  align = 'end',
  sideOffset = 4,
  onKeyDown,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        data-slot="select-content"
        position={position}
        align={align}
        sideOffset={sideOffset}
        className={cn(
          'z-50 box-border w-(--radix-select-trigger-width) max-h-[min(280px,var(--radix-select-content-available-height))] overflow-hidden border border-rule rounded-float bg-sheet text-ink shadow-float outline-none',
          className,
        )}
        // The open list's keys are its own: React hands them up through the portal, so Enter would also press Onboarding's Continue and Esc close it.
        onKeyDown={(e) => {
          e.stopPropagation();
          onKeyDown?.(e);
        }}
        {...props}
      >
        {/* Radix hides the scrollbar, so a list with more says so with a chevron. */}
        <SelectPrimitive.ScrollUpButton className={SCROLL}>
          <ChevronUpIcon aria-hidden="true" className="size-4" />
        </SelectPrimitive.ScrollUpButton>
        <SelectPrimitive.Viewport className="p-1.5">{children}</SelectPrimitive.Viewport>
        <SelectPrimitive.ScrollDownButton className={SCROLL}>
          <ChevronDownIcon aria-hidden="true" className="size-4" />
        </SelectPrimitive.ScrollDownButton>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      // What it saves, for the bench: Radix keeps the value out of the page.
      data-value={props.value}
      className={cn(
        CHOICE_ROW,
        'outline-none select-none data-highlighted:bg-highlight data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <span className="min-w-0 flex-1 truncate">
        <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      </span>
      <SelectPrimitive.ItemIndicator asChild>
        <CheckIcon aria-hidden="true" className={CHOICE_TICK} />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

export {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  CHOICE_TRIGGER,
  CHOICE_CHEVRON,
  CHOICE_ROW,
  CHOICE_TICK,
};
