import { formatIsoDate } from './date';

const MAX_CANVAS_DIM = 16_384;
const MAX_CANVAS_AREA = 16_384 * 4_096;
/** jsPDF caps page dimensions at 14,400pt; with unit: 'px' (96/72 ≈ 1.333pt/px), 10,800px is 14,400pt. */
export const MAX_PDF_PX = 10_800;

export function computeExportPixelRatio(width: number, height: number): number {
  if (width <= 0 || height <= 0) return 2;
  const byWidth = MAX_CANVAS_DIM / width;
  const byHeight = MAX_CANVAS_DIM / height;
  const byArea = Math.sqrt(MAX_CANVAS_AREA / (width * height));
  const rawRatio = Math.min(2, byWidth, byHeight, byArea);
  if (rawRatio < 0.5) {
    const tooWide = byWidth < 0.5;
    const tooTall = byHeight < 0.5;
    if (tooTall && !tooWide) {
      throw new Error(
        `Chart is too tall (${String(Math.round(height))}px) to export. Collapse some rows and try again.`,
      );
    }
    if (tooWide && !tooTall) {
      throw new Error(
        `Chart is too wide (${String(Math.round(width))}px) to export at current zoom. Zoom out to Month or Quarter and try again.`,
      );
    }
    if (tooWide && tooTall) {
      throw new Error(
        `Chart is too large (${String(Math.round(width))}×${String(Math.round(height))}px) to export. Zoom out or collapse rows and try again.`,
      );
    }
    if (height > width) {
      throw new Error(
        `Chart is too tall (${String(Math.round(height))}px) to export. Collapse some rows and try again.`,
      );
    }
    throw new Error(
      `Chart is too wide (${String(Math.round(width))}px) to export at current zoom. Zoom out to Month or Quarter and try again.`,
    );
  }
  return rawRatio;
}

export function computePdfPageSize(
  imgWidth: number,
  imgHeight: number,
  pixelRatio: number,
): { width: number; height: number } {
  const rawW = imgWidth / pixelRatio;
  const rawH = imgHeight / pixelRatio;
  if (rawW <= 0 || rawH <= 0) return { width: rawW, height: rawH };
  const pdfScale = Math.min(1, MAX_PDF_PX / rawW, MAX_PDF_PX / rawH);
  return { width: rawW * pdfScale, height: rawH * pdfScale };
}

/**
 * Temporarily removes overflow clipping so the full scrollable
 * content is captured, then restores original styles.
 */
async function captureAsDataUrl(element: HTMLElement): Promise<{ dataUrl: string; pixelRatio: number }> {
  const { toPng } = await import('html-to-image');

  const origOverflow = element.style.overflow;
  const origOverflowX = element.style.overflowX;
  const origWidth = element.style.width;
  const origHeight = element.style.height;
  const origMaxWidth = element.style.maxWidth;
  const origScrollLeft = element.scrollLeft;
  const origScrollTop = element.scrollTop;

  element.style.overflow = 'visible';
  element.style.overflowX = 'visible';
  element.style.height = 'auto';
  element.style.maxWidth = 'none';
  element.scrollLeft = 0;
  element.scrollTop = 0;

  // Temporarily hide elements marked data-export-hide so they don't contribute
  // to measured scrollWidth/scrollHeight or leave trailing empty space in the captured image.
  const hiddenElements = (element.hasAttribute('data-export-hide') ? [element] : []).concat(
    Array.from(element.querySelectorAll<HTMLElement>('[data-export-hide]')),
  );
  const origDisplays = hiddenElements.map((el) => el.style.display);
  hiddenElements.forEach((el) => {
    el.style.display = 'none';
  });

  element.style.width = `${String(element.scrollWidth)}px`;

  const scaledStrokes: Array<{ el: Element; orig: string | null }> = [];
  try {
    const captureWidth = element.scrollWidth;
    const captureHeight = element.scrollHeight;
    const pixelRatio = computeExportPixelRatio(captureWidth, captureHeight);
    if (pixelRatio < 1) {
      const strokeScale = 1 / pixelRatio;
      for (const el of Array.from(element.querySelectorAll('svg [stroke-width]'))) {
        if (el.hasAttribute('data-export-hide')) continue;
        const orig = el.getAttribute('stroke-width');
        const width = orig !== null ? Number.parseFloat(orig) : Number.NaN;
        if (!Number.isFinite(width) || width <= 0 || width > 4) continue;
        scaledStrokes.push({ el, orig });
        el.setAttribute('stroke-width', String(Math.round(width * strokeScale * 100) / 100));
      }
    }
    const dataUrl = await toPng(element, {
      pixelRatio,
      width: captureWidth,
      height: captureHeight,
      backgroundColor: getComputedStyle(element).backgroundColor || '#08090a',
      // Leave interactive-only affordances (e.g. the column picker, unscheduled section) out of the image
      filter: (node) =>
        !(
          typeof (node as { hasAttribute?: unknown }).hasAttribute === 'function' &&
          node.hasAttribute('data-export-hide')
        ),
    });
    return { dataUrl, pixelRatio };
  } finally {
    scaledStrokes.forEach(({ el, orig }) => {
      if (orig === null) el.removeAttribute('stroke-width');
      else el.setAttribute('stroke-width', orig);
    });
    hiddenElements.forEach((el, i) => {
      el.style.display = origDisplays[i] ?? '';
    });
    element.style.overflow = origOverflow;
    element.style.overflowX = origOverflowX;
    element.style.width = origWidth;
    element.style.height = origHeight;
    element.style.maxWidth = origMaxWidth;
    element.scrollLeft = origScrollLeft;
    element.scrollTop = origScrollTop;
  }
}

export async function exportAsPng(element: HTMLElement): Promise<void> {
  const { dataUrl } = await captureAsDataUrl(element);

  const link = document.createElement('a');
  link.download = `gantt-${formatIsoDate(new Date())}.png`;
  link.href = dataUrl;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function exportAsPdf(element: HTMLElement): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const { dataUrl, pixelRatio } = await captureAsDataUrl(element);

  // Load image to get dimensions
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => {
      resolve();
    };
    img.onerror = () => {
      reject(new Error('Failed to load captured image'));
    };
    img.src = dataUrl;
  });

  const { width: pdfWidth, height: pdfHeight } = computePdfPageSize(img.width, img.height, pixelRatio);

  const pdf = new jsPDF({
    orientation: pdfWidth > pdfHeight ? 'landscape' : 'portrait',
    unit: 'px',
    format: [pdfWidth, pdfHeight],
  });

  pdf.addImage(dataUrl, 'PNG', 0, 0, pdfWidth, pdfHeight);
  pdf.save(`gantt-${formatIsoDate(new Date())}.pdf`);
}
