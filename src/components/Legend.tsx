import { memo } from 'react';
import { SCHEDULE_STATE_LABELS, SCHEDULE_STATES, scheduleStateClass } from '@/utils/scheduleState';

function ArrowSwatch({ color, dasharray }: { color: string; dasharray?: string }) {
  return (
    <svg width="22" height="10" viewBox="0 0 22 10" fill="none" className="shrink-0" aria-hidden="true">
      <line x1="1" y1="5" x2="16" y2="5" stroke={color} strokeWidth="1.5" strokeDasharray={dasharray} />
      <polygon points="15 2, 21 5, 15 8" fill={color} />
    </svg>
  );
}

export default memo(function Legend() {
  return (
    <div data-testid="chart-legend" className="flex flex-col gap-3">
      <div className="text-[10.5px] uppercase tracking-wider text-text-muted font-semibold">Schedule states</div>
      <div className="grid grid-cols-1 gap-2">
        {SCHEDULE_STATES.map((state) => (
          <div key={state} className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
            <div className={`w-5 h-2 rounded-[3px] shrink-0 bar-swatch ${scheduleStateClass(state)}`} />
            <span>{SCHEDULE_STATE_LABELS[state]}</span>
          </div>
        ))}
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <div
            data-testid="legend-today-swatch"
            className="w-5 h-2 rounded-[3px] bg-accent/20 border border-border-primary shrink-0"
          />
          <span>Today</span>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <div className="w-5 flex items-center justify-center shrink-0">
            <span className="w-2.5 h-2.5 rotate-45 rounded-[2px] bg-milestone border border-milestone-border" />
          </div>
          <span>Milestone</span>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <div
            data-testid="legend-implicit-bar-swatch"
            className="w-5 h-2 rounded-[3px] shrink-0 bar-swatch bar-not-started opacity-75 border border-dashed border-white/70"
          />
          <span>Estimated date</span>
        </div>
      </div>

      <div className="border-t border-border-primary pt-2 text-[10.5px] uppercase tracking-wider text-text-muted font-semibold">
        Dependencies
      </div>

      <div className="grid grid-cols-1 gap-2">
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <ArrowSwatch color="currentColor" />
          <span>Dependency</span>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <ArrowSwatch color="var(--color-high)" dasharray="8 4" />
          <span>Schedule conflict</span>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <ArrowSwatch color="var(--color-cross-project)" dasharray="4 3" />
          <span>Cross-project</span>
        </div>
      </div>

      <div className="border-t border-border-primary pt-2 text-[10.5px] uppercase tracking-wider text-text-muted font-semibold">
        Initiative health
      </div>

      <div className="grid grid-cols-1 gap-2">
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <div className="w-5 flex items-center justify-center shrink-0">
            <span data-testid="legend-health-onTrack" className="w-2 h-2 rounded-full bg-success" />
          </div>
          <span>On track</span>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <div className="w-5 flex items-center justify-center shrink-0">
            <span data-testid="legend-health-atRisk" className="w-2 h-2 rounded-full bg-medium" />
          </div>
          <span>At risk</span>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-text-secondary font-medium">
          <div className="w-5 flex items-center justify-center shrink-0">
            <span data-testid="legend-health-offTrack" className="w-2 h-2 rounded-full bg-urgent" />
          </div>
          <span>Off track</span>
        </div>
      </div>
    </div>
  );
});
