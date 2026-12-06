import { memo } from 'react';
import { SCHEDULE_STATE_LABELS, SCHEDULE_STATES, scheduleStateClass } from '@/utils/scheduleState';

interface Props {
  variant?: 'inline' | 'popover';
}

function ArrowSwatch({ color, dasharray }: { color: string; dasharray?: string }) {
  return (
    <svg width="22" height="10" viewBox="0 0 22 10" fill="none" className="shrink-0" aria-hidden="true">
      <line x1="1" y1="5" x2="16" y2="5" stroke={color} strokeWidth="1.5" strokeDasharray={dasharray} />
      <polygon points="15 2, 21 5, 15 8" fill={color} />
    </svg>
  );
}

export default memo(function Legend({ variant = 'inline' }: Props) {
  const isPopover = variant === 'popover';

  return (
    <div
      data-testid="chart-legend"
      className={
        isPopover
          ? 'flex flex-col gap-3'
          : 'inline-flex items-center gap-5 mb-8 bg-bg-card/50 border border-border-primary rounded-lg px-4 py-2.5 flex-wrap print:hidden'
      }
    >
      {isPopover && (
        <div className="text-[10.5px] uppercase tracking-wider text-text-muted font-semibold">Schedule states</div>
      )}
      <div className={isPopover ? 'grid grid-cols-1 gap-2' : 'contents'}>
        {SCHEDULE_STATES.map((state) => (
          <div key={state} className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
            <div className={`w-5 h-2 rounded-[3px] shrink-0 bar-swatch ${scheduleStateClass(state)}`} />
            <span>{SCHEDULE_STATE_LABELS[state]}</span>
          </div>
        ))}
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <div className="w-5 h-2 rounded-[3px] bg-accent/20 border border-border-primary shrink-0" />
          <span>Today</span>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <div className="w-5 flex items-center justify-center shrink-0">
            <span className="w-2.5 h-2.5 rotate-45 rounded-[2px] bg-amber-500 border border-amber-600 dark:border-amber-400" />
          </div>
          <span>Milestone</span>
        </div>
      </div>

      {isPopover && (
        <div className="border-t border-border-primary pt-2 text-[10.5px] uppercase tracking-wider text-text-muted font-semibold">
          Dependencies
        </div>
      )}

      <div className={isPopover ? 'grid grid-cols-1 gap-2' : 'contents'}>
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <ArrowSwatch color="currentColor" />
          <span>Dependency</span>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <ArrowSwatch color="#f97316" dasharray="4 2" />
          <span>Schedule conflict</span>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <ArrowSwatch color="#8b5cf6" dasharray="3 2" />
          <span>Cross-project</span>
        </div>
      </div>
    </div>
  );
});
