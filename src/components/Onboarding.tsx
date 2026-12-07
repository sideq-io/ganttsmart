import { useEffect, useRef, useState } from 'react';

interface Props {
  onComplete: () => void;
}

const steps = [
  {
    title: 'Welcome to GanttSmart! 🎉',
    description:
      'Your Gantt chart companion for Linear. Visualize project timelines, track progress, and manage tasks — all in one view.',
    tip: null,
  },
  {
    title: 'Switch Projects',
    description:
      'Use the folder breadcrumb switcher in the header to browse Initiatives, Sub-initiatives, Projects, or the Workspace root.',
    tip: 'Your last selected scope is remembered automatically, and deep links preserve your place.',
  },
  {
    title: 'Filter & Search',
    description:
      'Use the column-header search box (Search tasks… / Search items…) to find items by name or ID, and filter by Assignee, Status, or Start/Due date range directly from column headers.',
    tip: 'Right-click any header or click the column picker icon to toggle Duration, Priority, Sub-issues, Blocked by, and Blocks.',
  },
  {
    title: 'Interact with Tasks',
    description:
      'Bar colors show schedule state (Done, In Progress, Late to Start, Overdue, Not Started). Click any bar or press Enter / i for details, s for status, F2 to rename, and drag bar edge connector dots (or edit Blocked by / Blocks cells) for dependencies.',
    tip: 'Drag bars to reschedule while skipping weekends and shared Days Off from the Account menu.',
  },
  {
    title: 'Zoom, Pan & Export',
    description:
      'Hold Ctrl/Cmd + scroll (or pinch) anywhere on the chart to zoom, and drag the timeline ruler or background to pan. Switch Light, Dark, or System theme and export PNG or PDF from the Account menu.',
    tip: 'Press R to sync, + / − to zoom, and Ctrl/Cmd + Z to undo.',
  },
];

export default function Onboarding({ onComplete }: Props) {
  const [step, setStep] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const current = steps[step];
  const isLast = step === steps.length - 1;

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => {
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        onComplete();
      }
    };
    document.addEventListener('keydown', handler, true);
    return () => {
      document.removeEventListener('keydown', handler, true);
    };
  }, [onComplete]);

  if (!current) return null;

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[300] p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-dialog-title"
        tabIndex={-1}
        className="bg-bg-card border border-border-secondary rounded-lg p-8 max-w-md w-full shadow-xl outline-none"
      >
        {/* Progress dots */}
        <div className="flex justify-center gap-2 mb-6">
          {steps.map((_, i) => (
            <div
              key={i}
              className={`w-2 h-2 rounded-full transition-all ${
                i === step ? 'bg-accent w-6' : i < step ? 'bg-accent/50' : 'bg-border-secondary'
              }`}
            />
          ))}
        </div>

        {/* Content */}
        <h2 id="onboarding-dialog-title" className="text-lg font-bold text-text-primary mb-3 text-center">
          {current.title}
        </h2>
        <p className="text-sm text-text-secondary leading-relaxed text-center mb-4">{current.description}</p>

        {current.tip && (
          <div className="bg-accent/10 border border-accent/20 rounded-md px-4 py-2.5 mb-6">
            <p className="text-xs text-accent">💡 {current.tip}</p>
          </div>
        )}

        {/* Actions */}
        <div className="flex items-center justify-between mt-6">
          <button
            onClick={onComplete}
            className="text-xs text-text-muted hover:text-text-secondary transition-colors cursor-pointer"
          >
            Skip tour
          </button>

          <div className="flex gap-2">
            {step > 0 && (
              <button
                onClick={() => {
                  setStep(step - 1);
                }}
                className="px-4 py-2 bg-bg-hover border border-border-secondary rounded-md text-sm text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
              >
                Back
              </button>
            )}
            <button
              onClick={() => {
                if (isLast) onComplete();
                else setStep(step + 1);
              }}
              className="px-5 py-2 bg-accent text-white rounded-md text-sm font-medium hover:opacity-90 transition-opacity cursor-pointer"
            >
              {isLast ? 'Get Started' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
