import * as SliderPrimitive from "@radix-ui/react-slider";
import {
  type ComponentPropsWithoutRef,
  type ElementRef,
  forwardRef,
  useEffect,
  useState,
} from "react";
import { cn } from "@/lib/utils";

const Slider = forwardRef<
  ElementRef<typeof SliderPrimitive.Root>,
  ComponentPropsWithoutRef<typeof SliderPrimitive.Root>
>(({ className, value, max = 100, ...props }, ref) => {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const current = Array.isArray(value) ? (value[0] ?? 0) : 0;
  const cap = Number(max) || 1;
  const pct = Math.max(0, Math.min(100, (current / cap) * 100));

  if (!mounted) {
    return (
      <div className={cn("relative flex w-full touch-none select-none items-center py-3", className)}>
        <div className="relative h-1 w-full grow overflow-hidden rounded-full bg-foreground/12">
          <div className="absolute h-full bg-foreground" style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  }

  return (
    <SliderPrimitive.Root
      ref={ref}
      className={cn("relative flex w-full touch-none select-none items-center py-3", className)}
      value={value}
      max={max}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-1 w-full grow overflow-hidden rounded-full bg-foreground/12">
        <SliderPrimitive.Range className="absolute h-full bg-foreground" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb aria-label={props["aria-label"]} className="block size-3 rounded-full bg-foreground shadow-sm transition-[transform,box-shadow] duration-200 ease-out hover:scale-125 hover:shadow-[0_0_0_6px_rgba(255,255,255,0.12)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70" />
    </SliderPrimitive.Root>
  );
});
Slider.displayName = SliderPrimitive.Root.displayName;

export { Slider };
