import type * as React from 'react';
import { cn } from '@/lib/utils';

// Why part of a View is not as expected: a sheet box with a rule edge and 6px corners, a 14px icon in pencil, a title in ink and a line in pencil. A note, not shadcn's `alert` role: it is there when the View opens, so VoiceOver reads it in its place and never cuts in with it.
function Alert({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert"
      role="note"
      className={cn(
        'grid gap-x-2.5 gap-y-0.5 px-3 py-2.5 border border-rule rounded-row bg-sheet text-small wrap-anywhere has-[>svg]:grid-cols-[auto_1fr] *:[svg]:row-span-2 *:[svg]:mt-[3px] *:[svg]:text-pencil',
        className,
      )}
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div data-slot="alert-title" className={cn('text-ink font-medium', className)} {...props} />
  );
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="alert-description" className={cn('text-pencil', className)} {...props} />;
}

export { Alert, AlertTitle, AlertDescription };
