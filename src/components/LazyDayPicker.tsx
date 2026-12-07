import { lazy, Suspense, useEffect, useRef, type ComponentProps } from 'react';
import type { DayPicker as DayPickerType } from 'react-day-picker';

const DayPickerLazy = lazy(() =>
  import('react-day-picker').then((m) => ({
    default: function InnerDayPicker(props: ComponentProps<typeof DayPickerType>) {
      const wrapRef = useRef<HTMLDivElement>(null);
      useEffect(() => {
        const popover = wrapRef.current?.closest('[data-popover]');
        if (popover && !popover.contains(document.activeElement)) {
          wrapRef.current?.querySelector<HTMLElement>('button[tabindex="0"], button')?.focus();
        }
      }, []);
      const { DayPicker } = m;
      return (
        <div ref={wrapRef}>
          <DayPicker {...props} />
        </div>
      );
    },
  })),
);

type DayPickerProps = ComponentProps<typeof DayPickerType>;

export default function LazyDayPicker(props: DayPickerProps) {
  return (
    <Suspense
      fallback={
        <div className="w-[252px] h-[240px] flex items-center justify-center text-xs text-text-muted">
          Loading calendar…
        </div>
      }
    >
      <DayPickerLazy {...props} />
    </Suspense>
  );
}
