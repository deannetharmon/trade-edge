import { describe, expect, it } from 'vitest';
import { isPdfFile, PDF_MAX_PAGES, pdfPagesNote, planPdfPages } from '../pdfAttachments';

describe('isPdfFile', () => {
  it('knows a PDF by type, or by name when the browser gives no type', () => {
    expect(isPdfFile({ name: 'a.pdf', type: 'application/pdf' })).toBe(true);
    expect(isPdfFile({ name: 'Statement.PDF', type: '' })).toBe(true);
    expect(isPdfFile({ name: 'shot.png', type: 'image/png' })).toBe(false);
    expect(isPdfFile({ name: 'pdf-notes.txt', type: 'text/plain' })).toBe(false);
  });
});

describe('planPdfPages', () => {
  it('takes every page when they fit', () => {
    expect(planPdfPages(3, 5)).toEqual({ render: 3, skipped: 0 });
  });
  it('never takes more than the page cap', () => {
    expect(planPdfPages(12, 10)).toEqual({ render: PDF_MAX_PAGES, skipped: 12 - PDF_MAX_PAGES });
  });
  it('never takes more than the free image slots', () => {
    expect(planPdfPages(4, 2)).toEqual({ render: 2, skipped: 2 });
    expect(planPdfPages(4, 0)).toEqual({ render: 0, skipped: 4 });
  });
  it('handles an empty or bad count', () => {
    expect(planPdfPages(0, 5)).toEqual({ render: 0, skipped: 0 });
    expect(planPdfPages(Number.NaN, 5)).toEqual({ render: 0, skipped: 0 });
  });
});

describe('pdfPagesNote', () => {
  it('says how many pages were used, only when some were left out', () => {
    expect(pdfPagesNote('Q3.pdf', { render: 5, skipped: 7 })).toBe('Q3.pdf: using the first 5 of 12 pages.');
    expect(pdfPagesNote('Q3.pdf', { render: 3, skipped: 0 })).toBeNull();
  });
});
