import { describe, expect, it } from 'vitest';
import { computeExportPixelRatio, computePdfPageSize, MAX_PDF_PX } from './export';

describe('computeExportPixelRatio', () => {
  it('returns 2 for normal chart dimensions', () => {
    expect(computeExportPixelRatio(1600, 900)).toBe(2);
  });

  it('clamps pixelRatio cleanly for wide charts up to 32,768px (ratio >= 0.5)', () => {
    // 20,478px chart fits within MAX_CANVAS_DIM at ~0.80x
    expect(computeExportPixelRatio(20_478, 506)).toBeCloseTo(16_384 / 20_478, 6);
    // Exact 0.5 floor at 32,768px
    expect(computeExportPixelRatio(32_768, 500)).toBe(0.5);
  });

  it('clamps pixelRatio below 2 for large-area multi-year timelines within bounds', () => {
    const ratio = computeExportPixelRatio(12_000, 4_000);
    expect(ratio).toBeCloseTo(Math.sqrt((16_384 * 4_096) / (12_000 * 4_000)), 6);
  });

  it('throws width-specific guidance when width requires < 0.5 pixelRatio', () => {
    expect(() => computeExportPixelRatio(40_000, 500)).toThrow(
      /Chart is too wide \(40000px\).*Zoom out to Month or Quarter/,
    );
  });

  it('throws height-specific guidance when height requires < 0.5 pixelRatio', () => {
    expect(() => computeExportPixelRatio(1_000, 40_000)).toThrow(/Chart is too tall \(40000px\).*Collapse some rows/);
  });

  it('throws combined guidance when both width and height exceed 32,768px', () => {
    expect(() => computeExportPixelRatio(40_000, 40_000)).toThrow(/Chart is too large \(40000×40000px\)/);
  });

  it('throws area-only guidance when width and height are within 32,768px but area exceeds MAX_CANVAS_AREA at 0.5x', () => {
    // 20,000 x 15,000 -> byWidth = 0.819 >= 0.5, byHeight = 1.092 >= 0.5, area = 300M > 4 * 67.1M
    expect(() => computeExportPixelRatio(20_000, 15_000)).toThrow(
      /Chart is too wide \(20000px\).*Zoom out to Month or Quarter/,
    );
    expect(() => computeExportPixelRatio(15_000, 20_000)).toThrow(/Chart is too tall \(20000px\).*Collapse some rows/);
  });
});

describe('computePdfPageSize', () => {
  it('keeps normal charts unscaled', () => {
    expect(computePdfPageSize(1600, 900, 2)).toEqual({ width: 800, height: 450 });
  });

  it('scales wide or tall PDF pages proportionally to fit within jsPDF MAX_PDF_PX (10,800px)', () => {
    // 14,318 CSS px at 1x -> scaled to width 10,800
    const wide = computePdfPageSize(14_318, 1_000, 1);
    expect(wide.width).toBe(MAX_PDF_PX);
    expect(wide.height).toBeCloseTo((1_000 * MAX_PDF_PX) / 14_318, 6);

    const tall = computePdfPageSize(1_000, 21_600, 1);
    expect(tall.height).toBe(MAX_PDF_PX);
    expect(tall.width).toBe(500);
  });
});
