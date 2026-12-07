import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { computePopoverPosition } from '@/utils/popoverPosition';

export interface InfoTooltipTriggerProps {
  ref: (el: HTMLElement | null) => void;
  'aria-describedby'?: string;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
  onMouseDown: () => void;
}

interface Props {
  /** Concise 1–2 sentence explanatory copy */
  content: string;
  placement?: 'top' | 'bottom';
  align?: 'start' | 'center' | 'end';
  /** Hover open delay in milliseconds (default: 150ms; keyboard focus opens immediately) */
  delayMs?: number;
  /** Disable tooltip (e.g. while an anchored popover on the same trigger is open) */
  disabled?: boolean;
  children: (triggerProps: InfoTooltipTriggerProps) => ReactElement;
}

const VIEWPORT_MARGIN = 8;
const TOOLTIP_GAP = 6;

export default function InfoTooltip({
  content,
  placement = 'bottom',
  align = 'center',
  delayMs = 150,
  disabled = false,
  children,
}: Props) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const anchorElRef = useRef<HTMLElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerDownRef = useRef(false);
  const tooltipId = useId();

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setOpen(false);
    setCoords(null);
  }, [clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);

  useEffect(() => {
    if (disabled || !content) {
      hide();
    }
  }, [disabled, content, hide]);

  const visible = open && !disabled && Boolean(content);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        hide();
      }
    };
    const onScroll = () => {
      hide();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [visible, hide]);

  useLayoutEffect(() => {
    if (!visible) return;
    const anchorEl = anchorElRef.current;
    const tooltipEl = tooltipRef.current;
    if (!anchorEl || !tooltipEl) return;

    const anchorRect = anchorEl.getBoundingClientRect();
    const popRect = tooltipEl.getBoundingClientRect();
    const vpWidth = window.innerWidth;
    const vpHeight = window.innerHeight;

    const pos = computePopoverPosition(
      anchorRect,
      { width: popRect.width, height: popRect.height },
      { width: vpWidth, height: vpHeight },
      {
        placement,
        align: align === 'center' ? 'start' : align,
        gap: TOOLTIP_GAP,
        viewportMargin: VIEWPORT_MARGIN,
        flip: true,
        flipHorizontal: align !== 'center',
      },
    );

    let left = pos.left;
    if (align === 'center') {
      const centeredLeft = anchorRect.left + anchorRect.width / 2 - popRect.width / 2;
      const minLeft = VIEWPORT_MARGIN;
      const maxLeft = Math.max(VIEWPORT_MARGIN, vpWidth - popRect.width - VIEWPORT_MARGIN);
      left = Math.min(Math.max(centeredLeft, minLeft), maxLeft);
    }

    setCoords({ top: pos.top, left });
  }, [visible, placement, align, content]);

  const setAnchorRef = useCallback((el: HTMLElement | null) => {
    anchorElRef.current = el;
  }, []);

  const onMouseEnter = useCallback(() => {
    if (disabled || !content) return;
    clearTimer();
    if (delayMs <= 0) {
      setOpen(true);
    } else {
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setOpen(true);
      }, delayMs);
    }
  }, [disabled, content, clearTimer, delayMs]);

  const onMouseLeave = useCallback(() => {
    pointerDownRef.current = false;
    hide();
  }, [hide]);

  const onMouseDown = useCallback(() => {
    pointerDownRef.current = true;
    hide();
    requestAnimationFrame(() => {
      pointerDownRef.current = false;
    });
  }, [hide]);

  const onFocus = useCallback(() => {
    if (disabled || !content) return;
    if (pointerDownRef.current) {
      pointerDownRef.current = false;
      return;
    }
    clearTimer();
    setOpen(true);
  }, [disabled, content, clearTimer]);

  const onBlur = useCallback(() => {
    pointerDownRef.current = false;
    hide();
  }, [hide]);

  const triggerProps: InfoTooltipTriggerProps = {
    ref: setAnchorRef,
    ...(visible ? { 'aria-describedby': tooltipId } : {}),
    onMouseEnter,
    onMouseLeave,
    onFocus,
    onBlur,
    onMouseDown,
  };

  return (
    <>
      {children(triggerProps)}
      {visible &&
        createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            data-export-hide
            className="fixed z-[260] pointer-events-none select-none print:hidden max-w-[260px] px-2.5 py-1.5 rounded-md bg-bg-card border border-border-secondary shadow-lg text-[11px] leading-snug text-text-primary font-normal normal-case tracking-normal"
            style={coords ? { top: coords.top, left: coords.left } : { top: -9999, left: -9999, visibility: 'hidden' }}
          >
            {content}
          </div>,
          document.body,
        )}
    </>
  );
}
