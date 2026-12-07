import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportAsPdf, exportAsPng } from './export';

interface ToPngOptions {
  height?: number;
  width?: number;
  pixelRatio?: number;
  backgroundColor?: string;
  filter: (node: HTMLElement) => boolean;
}

const mockToPng = vi.fn<(_el: HTMLElement, _opts: ToPngOptions) => Promise<string>>();
vi.mock('html-to-image', () => ({
  toPng: (el: HTMLElement, opts: ToPngOptions) => mockToPng(el, opts),
}));

const mockPdfSave = vi.fn<(filename: string) => void>();
const mockPdfAddImage = vi.fn<(img: string, fmt: string, x: number, y: number, w: number, h: number) => void>();
const mockPdfConstructor = vi.fn<(opts: unknown) => void>();
vi.mock('jspdf', () => ({
  jsPDF: class {
    constructor(opts: unknown) {
      mockPdfConstructor(opts);
    }
    addImage = mockPdfAddImage;
    save = mockPdfSave;
  },
}));

describe('export utilities', () => {
  let createdElements: HTMLAnchorElement[];
  let clickSpies: Array<ReturnType<typeof vi.fn>>;
  let createAnchorMock: (tag: string) => HTMLAnchorElement;
  let mockBody: {
    appendChild: (child: HTMLElement) => HTMLElement;
    removeChild: (child: HTMLElement) => HTMLElement;
  };
  let bodyChildren: HTMLElement[];

  beforeEach(() => {
    createdElements = [];
    clickSpies = [];
    bodyChildren = [];
    mockToPng.mockReset();
    mockPdfSave.mockReset();
    mockPdfAddImage.mockReset();
    mockPdfConstructor.mockReset();

    // Stub global getComputedStyle
    vi.stubGlobal('getComputedStyle', () => ({
      backgroundColor: 'rgb(9, 9, 11)',
    }));

    // Stub global Image constructor
    class MockImage {
      width = 800;
      height = 600;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        setTimeout(() => this.onload?.(), 0);
      }
    }
    vi.stubGlobal('Image', MockImage);

    mockBody = {
      appendChild: (child: HTMLElement) => {
        bodyChildren.push(child);
        return child;
      },
      removeChild: (child: HTMLElement) => {
        const idx = bodyChildren.indexOf(child);
        if (idx >= 0) bodyChildren.splice(idx, 1);
        return child;
      },
    };
    createAnchorMock = (tag: string) => {
      const clickSpy = vi.fn();
      clickSpies.push(clickSpy);
      const el = {
        tagName: tag.toUpperCase(),
        download: '',
        href: '',
        click: clickSpy,
      } as unknown as HTMLAnchorElement;
      createdElements.push(el);
      return el;
    };

    // Stub global document
    vi.stubGlobal('document', {
      body: mockBody,
      createElement: createAnchorMock,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function createMockExportTarget() {
    const hiddenChildWithInlineDisplay = {
      hasAttribute: (name: string) => name === 'data-export-hide',
      style: { display: 'block' },
    } as unknown as HTMLElement;

    const hiddenChildWithClassDisplay = {
      hasAttribute: (name: string) => name === 'data-export-hide',
      style: { display: '' },
    } as unknown as HTMLElement;

    const target = {
      scrollLeft: 42,
      scrollTop: 18,
      get scrollWidth() {
        const isHidden =
          hiddenChildWithInlineDisplay.style.display === 'none' && hiddenChildWithClassDisplay.style.display === 'none';
        return isHidden ? 1000 : 1200;
      },
      get scrollHeight() {
        const isHidden =
          hiddenChildWithInlineDisplay.style.display === 'none' && hiddenChildWithClassDisplay.style.display === 'none';
        return isHidden ? 560 : 800;
      },
      style: {
        overflow: 'auto',
        overflowX: 'auto',
        width: '100%',
        height: '100%',
        maxWidth: '100%',
      },
      hasAttribute: (_name: string) => false,
      querySelectorAll: (selector: string) => {
        if (selector === '[data-export-hide]') return [hiddenChildWithInlineDisplay, hiddenChildWithClassDisplay];
        return [];
      },
    } as unknown as HTMLElement;

    return { target, hiddenChildWithInlineDisplay, hiddenChildWithClassDisplay };
  }

  it('exportAsPng hides data-export-hide elements during capture and restores styles', async () => {
    const { target, hiddenChildWithInlineDisplay, hiddenChildWithClassDisplay } = createMockExportTarget();
    mockToPng.mockImplementation((_el, options) => {
      // While inside toPng, hidden child displays should have been set to 'none'
      expect(hiddenChildWithInlineDisplay.style.display).toBe('none');
      expect(hiddenChildWithClassDisplay.style.display).toBe('none');
      expect(target.style.height).toBe('auto');
      expect(target.scrollLeft).toBe(0);
      expect(target.scrollTop).toBe(0);

      // The captured dimensions reflect the reduced height/width with hidden elements excluded
      expect(options.height).toBe(560);
      expect(options.width).toBe(1000);

      // Test the filter function
      const filter = options.filter;
      expect(filter(hiddenChildWithInlineDisplay)).toBe(false);
      expect(filter(hiddenChildWithClassDisplay)).toBe(false);
      expect(filter({ hasAttribute: () => false } as unknown as HTMLElement)).toBe(true);

      return Promise.resolve('data:image/png;base64,mockpngdata');
    });

    await exportAsPng(target);

    // Target overflow, size, and scroll offsets restored
    expect(target.style.overflow).toBe('auto');
    expect(target.style.overflowX).toBe('auto');
    expect(target.style.width).toBe('100%');
    expect(target.style.height).toBe('100%');
    expect(target.style.maxWidth).toBe('100%');
    expect(target.scrollLeft).toBe(42);
    expect(target.scrollTop).toBe(18);

    // Hidden children display styles restored to their exact originals
    expect(hiddenChildWithInlineDisplay.style.display).toBe('block');
    expect(hiddenChildWithClassDisplay.style.display).toBe('');

    // A link was created, configured, clicked, and removed from document.body
    expect(createdElements.length).toBe(1);
    const link = createdElements[0];
    expect(link?.download).toMatch(/^gantt-\d{4}-\d{2}-\d{2}\.png$/);
    expect(link?.href).toBe('data:image/png;base64,mockpngdata');
    expect(clickSpies[0]).toHaveBeenCalled();
    expect(bodyChildren.length).toBe(0);
  });

  it('appends download link to document.body before click for Safari/WebKit compatibility', async () => {
    const { target } = createMockExportTarget();
    mockToPng.mockResolvedValue('data:image/png;base64,mockpngdata');

    let clickedWhileAttached = false;
    vi.stubGlobal('document', {
      body: mockBody,
      createElement: (tag: string) => {
        const el = createAnchorMock(tag);
        el.click = vi.fn(() => {
          clickedWhileAttached = bodyChildren.includes(el);
        });
        return el;
      },
    });

    await exportAsPng(target);

    expect(clickedWhileAttached).toBe(true);
    expect(bodyChildren.length).toBe(0);
  });

  it('exportAsPng restores styles even when toPng fails', async () => {
    const { target, hiddenChildWithInlineDisplay, hiddenChildWithClassDisplay } = createMockExportTarget();
    mockToPng.mockRejectedValue(new Error('Canvas render failure'));

    await expect(exportAsPng(target)).rejects.toThrow('Canvas render failure');

    expect(target.style.overflow).toBe('auto');
    expect(hiddenChildWithInlineDisplay.style.display).toBe('block');
    expect(hiddenChildWithClassDisplay.style.display).toBe('');
  });

  it('exportAsPng restores styles when chart exceeds max exportable dimensions and scales wide charts cleanly', async () => {
    const oversized = {
      scrollWidth: 40_000,
      scrollHeight: 600,
      style: { overflow: 'auto', overflowX: 'auto', width: '100%', maxWidth: '100%' },
      hasAttribute: () => false,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    await expect(exportAsPng(oversized)).rejects.toThrow(/Chart is too wide/);
    expect(oversized.style.overflow).toBe('auto');
    expect(oversized.style.width).toBe('100%');

    const wide = {
      scrollWidth: 20_478,
      scrollHeight: 506,
      style: { overflow: 'auto', overflowX: 'auto', width: '100%', maxWidth: '100%' },
      hasAttribute: () => false,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;
    mockToPng.mockImplementationOnce((_el, opts) => {
      expect(opts.pixelRatio).toBeCloseTo(16_384 / 20_478, 5);
      return Promise.resolve('data:image/png;base64,wide');
    });
    await exportAsPng(wide);
    expect(clickSpies[0]).toHaveBeenCalled();
  });

  it('exportAsPdf scales pages wider than 10,800px so jsPDF never crops the chart', async () => {
    class WideImage {
      width = 14_318;
      height = 1_000;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        setTimeout(() => this.onload?.(), 0);
      }
    }
    vi.stubGlobal('Image', WideImage);

    const wideTarget = {
      scrollWidth: 14_318,
      scrollHeight: 1_000,
      style: { overflow: 'auto', overflowX: 'auto', width: '100%', maxWidth: '100%' },
      hasAttribute: () => false,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;
    mockToPng.mockResolvedValueOnce('data:image/png;base64,widepdf');

    await exportAsPdf(wideTarget);
    const call = mockPdfAddImage.mock.calls[0];
    expect(call).toBeDefined();
    const [, , , , addedW, addedH] = call ?? [];
    expect(addedW).toBe(10_800);
    expect(addedH).toBeCloseTo((1_000 * 10_800) / 14_318, 4);
  });

  it('exportAsPdf generates and saves a PDF document with hidden elements restored', async () => {
    const { target, hiddenChildWithInlineDisplay, hiddenChildWithClassDisplay } = createMockExportTarget();
    mockToPng.mockImplementation((_el, options) => {
      expect(options.height).toBe(560);
      return Promise.resolve('data:image/png;base64,mockpngdata');
    });

    await exportAsPdf(target);

    expect(hiddenChildWithInlineDisplay.style.display).toBe('block');
    expect(hiddenChildWithClassDisplay.style.display).toBe('');
    expect(mockPdfAddImage).toHaveBeenCalledWith('data:image/png;base64,mockpngdata', 'PNG', 0, 0, 400, 300);
    expect(mockPdfSave).toHaveBeenCalledWith(expect.stringMatching(/^gantt-\d{4}-\d{2}-\d{2}\.pdf$/));
  });

  it('scales thin SVG strokes by 1 / pixelRatio when pixelRatio < 1 and restores them afterward', async () => {
    const makeStrokeEl = (width: string, exportHide = false) => {
      let strokeWidth: string | null = width;
      return {
        hasAttribute: (name: string) => name === 'data-export-hide' && exportHide,
        getAttribute: (name: string) => (name === 'stroke-width' ? strokeWidth : null),
        setAttribute: (name: string, val: string) => {
          if (name === 'stroke-width') strokeWidth = val;
        },
        removeAttribute: (name: string) => {
          if (name === 'stroke-width') strokeWidth = null;
        },
      } as unknown as Element;
    };

    const thinNormal = makeStrokeEl('1.5');
    const thinViolated = makeStrokeEl('2');
    const thickStroke = makeStrokeEl('8');
    const hiddenHitTarget = makeStrokeEl('3', true);

    const wideTarget = {
      scrollWidth: 20_478,
      scrollHeight: 506,
      style: { overflow: 'auto', overflowX: 'auto', width: '100%', maxWidth: '100%' },
      hasAttribute: () => false,
      querySelectorAll: (selector: string) => {
        if (selector === 'svg [stroke-width]') return [thinNormal, thinViolated, thickStroke, hiddenHitTarget];
        return [];
      },
    } as unknown as HTMLElement;

    const expectedRatio = 16_384 / 20_478;
    const expectedScale = 1 / expectedRatio;

    mockToPng.mockImplementationOnce(() => {
      expect(Number(thinNormal.getAttribute('stroke-width'))).toBeCloseTo(1.5 * expectedScale, 1);
      expect(Number(thinViolated.getAttribute('stroke-width'))).toBeCloseTo(2 * expectedScale, 1);
      // Thick strokes (> 4) and data-export-hide elements are left untouched
      expect(thickStroke.getAttribute('stroke-width')).toBe('8');
      expect(hiddenHitTarget.getAttribute('stroke-width')).toBe('3');
      return Promise.resolve('data:image/png;base64,wide');
    });

    await exportAsPng(wideTarget);

    // Originals restored after export
    expect(thinNormal.getAttribute('stroke-width')).toBe('1.5');
    expect(thinViolated.getAttribute('stroke-width')).toBe('2');
  });

  it('does not scale thin SVG strokes when pixelRatio >= 1', async () => {
    const thinEl = {
      hasAttribute: () => false,
      getAttribute: (name: string) => (name === 'stroke-width' ? '1.5' : null),
      setAttribute: vi.fn(),
      removeAttribute: vi.fn(),
    } as unknown as Element;

    const normalTarget = {
      scrollWidth: 1000,
      scrollHeight: 500,
      style: { overflow: 'auto', overflowX: 'auto', width: '100%', maxWidth: '100%' },
      hasAttribute: () => false,
      querySelectorAll: (selector: string) => (selector === 'svg [stroke-width]' ? [thinEl] : []),
    } as unknown as HTMLElement;

    mockToPng.mockResolvedValueOnce('data:image/png;base64,normal');
    await exportAsPng(normalTarget);
    expect((thinEl as unknown as { setAttribute: ReturnType<typeof vi.fn> }).setAttribute).not.toHaveBeenCalled();
  });

  it('hides root element when root carries data-export-hide and falls back to #08090a when backgroundColor is empty', async () => {
    vi.stubGlobal('getComputedStyle', () => ({ backgroundColor: '' }));
    const rootHidden = {
      scrollWidth: 600,
      scrollHeight: 400,
      style: { overflow: 'auto', overflowX: 'auto', width: '100%', maxWidth: '100%', display: 'flex' },
      hasAttribute: (name: string) => name === 'data-export-hide',
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    mockToPng.mockImplementationOnce((_el, opts) => {
      expect(rootHidden.style.display).toBe('none');
      expect(opts.backgroundColor).toBe('#08090a');
      expect(opts.filter(rootHidden)).toBe(false);
      return Promise.resolve('data:image/png;base64,root');
    });

    await exportAsPng(rootHidden);
    expect(rootHidden.style.display).toBe('flex');
  });

  it('exportAsPdf uses portrait orientation when height >= width and rejects cleanly on img.onerror', async () => {
    class PortraitImage {
      width = 600;
      height = 900;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        setTimeout(() => this.onload?.(), 0);
      }
    }
    vi.stubGlobal('Image', PortraitImage);
    const { target } = createMockExportTarget();
    mockToPng.mockResolvedValueOnce('data:image/png;base64,portrait');

    await exportAsPdf(target);
    expect(mockPdfConstructor).toHaveBeenCalledWith(expect.objectContaining({ orientation: 'portrait' }));

    class BrokenImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        setTimeout(() => this.onerror?.(), 0);
      }
    }
    vi.stubGlobal('Image', BrokenImage);
    mockToPng.mockResolvedValueOnce('data:image/png;base64,broken');
    await expect(exportAsPdf(target)).rejects.toThrow('Failed to load captured image');
  });
});
