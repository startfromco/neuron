import type * as React from 'react';
import { cn } from '@/lib/utils';
import { Slider as SliderPrimitive } from 'radix-ui';

// One thumb on a rule line, the part below the value in pencil. No motion; focus is the global ring.
// The name and spoken value go on the thumb, the element VoiceOver reads as the slider.
function Slider({
  className,
  'aria-labelledby': labelledBy,
  'aria-valuetext': valueText,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.Root> & { 'aria-valuetext'?: string }) {
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={cn(
        'relative flex h-7 w-full touch-none items-center select-none data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <SliderPrimitive.Track
        data-slot="slider-track"
        className="relative h-0.5 grow overflow-hidden rounded-full bg-highlight"
      >
        <SliderPrimitive.Range data-slot="slider-range" className="absolute h-full bg-box-edge" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        data-slot="slider-thumb"
        aria-labelledby={labelledBy}
        aria-valuetext={valueText}
        className="block size-3 rounded-full border-[1.5px] border-box-edge bg-sheet"
      />
    </SliderPrimitive.Root>
  );
}

export { Slider };
