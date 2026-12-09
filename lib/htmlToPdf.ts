// Web only: turn an HTML string into a real, properly paginated PDF and download
// it straight away (no print dialog). Uses the same CDN-loaded jsPDF + html2canvas
// approach as lib/calendarPdf.ts, so no npm install is needed.
//
// How it avoids "cut off" pages:
//   1. The HTML is rendered once, at the exact width of the printable area.
//   2. We measure every block in it (cards, table rows, headings, images...).
//   3. Pages are only ever split BETWEEN blocks, never through the middle of one,
//      and a heading is never left stranded at the bottom of a page.
//   4. Every page gets a header (logo + document title), a footer (generated
//      date + "Page X of Y") and proper margins.
// A block taller than a whole page (e.g. a huge text answer) is the only thing
// that can still be split, and then it is split cleanly at the page edge.

const JSPDF_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
const HTML2CANVAS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
const PDFLIB_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js';

export type PdfOptions = {
  /** Shown top-right of the header on every page, e.g. the form name. */
  title?: string;
  /** Smaller grey line under the title, e.g. "Submitted by Jane Doe". */
  subtitle?: string;
  /** Logo image URL shown top-left of every page. Falls back to text only. */
  logoUrl?: string;
  /** Footer text on the left. Defaults to "Generated <date> - Turnkey App". */
  footerText?: string;
  /**
   * Files (images or PDFs) to include once, after the form pages, with the same
   * header/footer. The same URL listed twice is only included once.
   */
  attachments?: PdfAttachment[];
};

export type PdfAttachment = { url: string; name?: string; label?: string };

export type PdfResult = {
  /** Names of attachments that could not be included (network, unsupported type...). */
  skipped: string[];
};

// One page worth of attachment, ready to be placed after the form pages.
type AttachmentPage =
  | { kind: 'image'; data: string; w: number; h: number; title: string; sub: string }
  | { kind: 'pdf'; pdfIndex: number; pageIndex: number; title: string; sub: string };

type LoadedPdf = { bytes: ArrayBuffer; pageCount: number };

// ---- Page geometry (A4 portrait, points) ----------------------------------
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN_X = 36;
const HEADER_H = 64;        // space reserved for the header band
const FOOTER_H = 52;        // space reserved for the footer band
const CONTENT_TOP = HEADER_H + 14;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const CONTENT_H = PAGE_H - CONTENT_TOP - FOOTER_H;

// The page content is rendered at this CSS width (≈ the printable width at 96dpi),
// so on-screen fonts map to sensible PDF sizes.
const RENDER_W_PX = Math.round((CONTENT_W * 96) / 72);

const YELLOW: [number, number, number] = [251, 191, 36];
const NAVY: [number, number, number] = [15, 23, 42];
const GREY: [number, number, number] = [100, 116, 139];
const LIGHT: [number, number, number] = [226, 232, 240];

function loadScript(src: string, globalName: string): Promise<any> {
  const w = window as any;
  if (w[globalName]) return Promise.resolve(w[globalName]);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () =>
      w[globalName] ? resolve(w[globalName]) : reject(new Error('PDF library failed to initialise.'));
    s.onerror = () =>
      reject(new Error('Could not load the PDF library. Check your internet connection and try again.'));
    document.head.appendChild(s);
  });
}

// jsPDF's built-in fonts only know Latin-1: swap fancy punctuation, drop the rest.
function pdfText(s: string): string {
  return (s ?? '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '')
    .trim();
}

function fitText(pdf: any, text: string, maxW: number): string {
  let t = pdfText(text);
  if (pdf.getTextWidth(t) <= maxW) return t;
  while (t.length > 1 && pdf.getTextWidth(t + '...') > maxW) t = t.slice(0, -1);
  return t.trimEnd() + '...';
}

async function loadLogo(url?: string): Promise<string | null> {
  if (!url) return null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('logo timeout')), 8000);
      img.onload = () => { clearTimeout(timer); resolve(); };
      img.onerror = () => { clearTimeout(timer); reject(new Error('logo failed')); };
      img.src = url;
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || 256;
    c.height = img.naturalHeight || 256;
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } catch {
    return null; // header just falls back to the text wordmark
  }
}

type Unit = { top: number; bottom: number; keepWithNext: boolean };

// Walk the rendered document and list the blocks that must not be split, in order.
function collectUnits(body: HTMLElement, win: Window, maxAtomicPx: number): Unit[] {
  const bodyTop = body.getBoundingClientRect().top;
  const units: Unit[] = [];

  const ATOMIC_TAGS = new Set(['TR', 'IMG', 'SVG', 'H1', 'H2', 'H3', 'H4', 'LI', 'CANVAS']);
  const HEADINGS = new Set(['H1', 'H2', 'H3', 'H4']);

  function walk(parent: Element) {
    for (const el of Array.from(parent.children)) {
      const cs = win.getComputedStyle(el);
      if (cs.display === 'none' || cs.position === 'fixed') continue;
      const r = el.getBoundingClientRect();
      if (r.height < 1) continue;

      const noBreak = (cs as any).breakInside === 'avoid' || (cs as any).pageBreakInside === 'avoid';
      const atomic =
        ATOMIC_TAGS.has(el.tagName.toUpperCase()) ||
        noBreak ||
        el.hasChildNodes() === false ||
        r.height <= maxAtomicPx ||
        el.children.length === 0;

      if (atomic) {
        units.push({
          top: r.top - bodyTop,
          bottom: r.bottom - bodyTop,
          keepWithNext: HEADINGS.has(el.tagName.toUpperCase()),
        });
      } else {
        walk(el);
      }
    }
  }

  walk(body);
  units.sort((a, b) => a.top - b.top || a.bottom - b.bottom);
  return units;
}

// Decide where each page starts/ends (in CSS px from the top of the document).
function paginate(units: Unit[], totalH: number, pageH: number): Array<[number, number]> {
  const pages: Array<[number, number]> = [];
  let start = 0;

  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u.bottom - start <= pageH + 0.5) continue; // still fits on this page

    if (u.top - start > 1) {
      // Something is already on this page: break before this block,
      // pulling any heading(s) directly above it along to the next page.
      let breakIdx = i;
      while (breakIdx > 0 && units[breakIdx - 1].keepWithNext && units[breakIdx - 1].top - start > 1) {
        breakIdx--;
      }
      // 1px above the block so its top border can never peek onto the previous page
      const breakY = Math.max(start + 1, units[breakIdx].top - 1);
      pages.push([start, breakY]);
      start = breakY;
      i = breakIdx - 1; // re-check from the block that now opens the new page
      continue;
    }

    // Block is taller than a full page by itself: cut it at the page edge.
    while (u.bottom - start > pageH + 0.5) {
      pages.push([start, start + pageH]);
      start += pageH;
    }
  }

  if (totalH - start > 2) pages.push([start, totalH]);
  if (pages.length === 0) pages.push([0, totalH]);
  return pages;
}

// ---- Attachments -------------------------------------------------------------

const ATTACH_LABEL_H = 34; // room for the "Attachment - ..." caption above the file
const MAX_IMG_PX = 2200;   // downscale huge phone photos so the PDF stays small

async function fetchBlob(url: string): Promise<Blob> {
  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

async function isPdfBlob(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
  return String.fromCharCode(...head) === '%PDF-';
}

async function blobToJpeg(blob: Blob): Promise<{ data: string; w: number; h: number }> {
  const objUrl = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('unsupported image'));
      img.src = objUrl;
    });
    const nw = img.naturalWidth, nh = img.naturalHeight;
    if (!nw || !nh) throw new Error('empty image');
    const scale = Math.min(1, MAX_IMG_PX / Math.max(nw, nh));
    const w = Math.max(1, Math.round(nw * scale));
    const h = Math.max(1, Math.round(nh * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ffffff';           // transparent PNGs would turn black as JPEG
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return { data: c.toDataURL('image/jpeg', 0.9), w, h };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

// Download every attachment once and work out the pages it will take.
async function prepareAttachments(
  list: PdfAttachment[] | undefined,
  pdfLib: () => Promise<any>
): Promise<{ pages: AttachmentPage[]; pdfs: LoadedPdf[]; skipped: string[] }> {
  const pages: AttachmentPage[] = [];
  const pdfs: LoadedPdf[] = [];
  const skipped: string[] = [];

  // "once": drop repeats of the same file
  const seen = new Set<string>();
  const unique = (list ?? []).filter((a) => {
    if (!a?.url || seen.has(a.url)) return false;
    seen.add(a.url);
    return true;
  });

  for (const att of unique) {
    const name = att.name || att.url.split('/').pop()?.split('?')[0] || 'Attachment';
    const title = `Attachment${att.label ? ' - ' + att.label : ''}`;
    try {
      const blob = await fetchBlob(att.url);
      if (await isPdfBlob(blob)) {
        const bytes = await blob.arrayBuffer();
        const lib = await pdfLib();
        const doc = await lib.PDFDocument.load(bytes.slice(0), { ignoreEncryption: true });
        const count = doc.getPageCount();
        if (count < 1) throw new Error('empty pdf');
        const pdfIndex = pdfs.push({ bytes, pageCount: count }) - 1;
        for (let i = 0; i < count; i++) {
          pages.push({
            kind: 'pdf', pdfIndex, pageIndex: i, title,
            sub: count > 1 ? `${name} (page ${i + 1} of ${count})` : name,
          });
        }
      } else {
        const img = await blobToJpeg(blob);
        pages.push({ kind: 'image', ...img, title, sub: name });
      }
    } catch {
      skipped.push(name);
    }
  }
  return { pages, pdfs, skipped };
}

function drawAttachmentCaption(pdf: any, title: string, sub: string) {
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.setTextColor(...NAVY);
  pdf.text(fitText(pdf, title, CONTENT_W), MARGIN_X, CONTENT_TOP + 12);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(...GREY);
  pdf.text(fitText(pdf, sub, CONTENT_W), MARGIN_X, CONTENT_TOP + 25);
}

// Fit (w x h) inside the area under the caption, centred horizontally.
function attachmentBox(w: number, h: number, maxScale: number) {
  const boxW = CONTENT_W;
  const boxH = CONTENT_H - ATTACH_LABEL_H;
  const scale = Math.min(boxW / w, boxH / h, maxScale);
  const dw = w * scale, dh = h * scale;
  return { x: MARGIN_X + (boxW - dw) / 2, y: CONTENT_TOP + ATTACH_LABEL_H, w: dw, h: dh };
}

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function drawHeaderFooter(
  pdf: any,
  pageNo: number,
  pageCount: number,
  opts: PdfOptions,
  logoData: string | null,
  footerLeft: string
) {
  // ---- Header ----
  let textX = MARGIN_X;
  if (logoData) {
    try {
      pdf.addImage(logoData, 'PNG', MARGIN_X, 18, 30, 30);
      textX = MARGIN_X + 38;
    } catch { /* ignore, text wordmark only */ }
  }
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(15);
  pdf.setTextColor(...NAVY);
  pdf.text('TURNKEY', textX, 39, { charSpace: 2 } as any);

  const rightEdge = PAGE_W - MARGIN_X;
  const maxTitleW = CONTENT_W - (textX - MARGIN_X) - 110;
  if (opts.title) {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.setTextColor(...NAVY);
    pdf.text(fitText(pdf, opts.title, maxTitleW), rightEdge, 32, { align: 'right' });
  }
  if (opts.subtitle) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(...GREY);
    pdf.text(fitText(pdf, opts.subtitle, maxTitleW), rightEdge, 45, { align: 'right' });
  }
  // yellow accent rule under the header
  pdf.setFillColor(...YELLOW);
  pdf.rect(MARGIN_X, HEADER_H - 4, CONTENT_W, 2, 'F');

  // ---- Footer ----
  const footerY = PAGE_H - FOOTER_H + 14;
  pdf.setDrawColor(...LIGHT);
  pdf.setLineWidth(0.75);
  pdf.line(MARGIN_X, footerY, PAGE_W - MARGIN_X, footerY);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(...GREY);
  pdf.text(fitText(pdf, footerLeft, CONTENT_W - 90), MARGIN_X, footerY + 16);
  pdf.text(`Page ${pageNo} of ${pageCount}`, PAGE_W - MARGIN_X, footerY + 16, { align: 'right' });
}

export async function downloadHtmlAsPdf(
  html: string,
  fileName: string,
  opts: PdfOptions = {}
): Promise<PdfResult> {
  const html2canvas = await loadScript(HTML2CANVAS_URL, 'html2canvas');
  const jsPDF = (await loadScript(JSPDF_URL, 'jspdf')).jsPDF;

  // Fetch the attachments first (once each) so we know the final page count
  // before drawing "Page X of Y".
  const att = await prepareAttachments(opts.attachments, () => loadScript(PDFLIB_URL, 'PDFLib'));

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText =
    `position:fixed;left:-10000px;top:0;width:${RENDER_W_PX}px;height:1200px;border:0;visibility:hidden;`;
  document.body.appendChild(iframe);

  try {
    await new Promise<void>((resolve, reject) => {
      iframe.onload = () => resolve();
      iframe.onerror = () => reject(new Error('Could not prepare the PDF.'));
      iframe.srcdoc = html;
    });

    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !doc.body || !win) throw new Error('Could not prepare the PDF.');

    // The PDF supplies its own margins/header/footer: neutralise the page's padding,
    // hide anything meant only for the phone/print version, and make sure cards,
    // rows and headings are treated as unbreakable.
    const fix = doc.createElement('style');
    fix.textContent = `
      html, body { margin: 0 !important; padding: 0 !important; background: #ffffff !important; }
      body { display: flow-root; width: ${RENDER_W_PX}px; box-sizing: border-box; }
      .pdf-hide-web { display: none !important; }
      .pdf-web-only { display: inline !important; }
      h1, h2, h3, h4 { break-after: avoid; }
      tr, img, .no-break { break-inside: avoid; }
    `;
    doc.head.appendChild(fix);

    // Wait for fonts and images (logo, signatures) so they appear in the PDF.
    try { await (doc as any).fonts?.ready; } catch { /* fine */ }
    await Promise.all(
      Array.from(doc.images)
        .filter((img) => !img.complete)
        .map((img) => new Promise((r) => { img.onload = img.onerror = () => r(null); }))
    );

    const body = doc.body as HTMLElement;

    // CSS px → PDF points for the content area.
    const ptPerPx = CONTENT_W / RENDER_W_PX;
    const pageHeightPx = CONTENT_H / ptPerPx;

    // html2canvas draws from its OWN copy of the page, whose layout can differ by a few
    // pixels from the original. So we measure the blocks inside that copy (onclone) —
    // that is exactly what ends up on the canvas, so page breaks land in the right place.
    let units: Unit[] = [];
    let measuredH = 0;
    let measuredW = RENDER_W_PX;

    const canvas: HTMLCanvasElement = await html2canvas(body, {
      scale: 2,
      backgroundColor: '#ffffff',
      useCORS: true,
      logging: false,
      windowWidth: RENDER_W_PX,
      onclone: (clonedDoc: Document) => {
        const cBody = clonedDoc.body as HTMLElement;
        const cWin = clonedDoc.defaultView as Window;
        const r = cBody.getBoundingClientRect();
        measuredW = r.width || RENDER_W_PX;
        measuredH = Math.max(cBody.scrollHeight, r.height);
        units = collectUnits(cBody, cWin, pageHeightPx * 0.3);
      },
    });

    const k = canvas.width / measuredW; // canvas px per CSS px
    const totalH = Math.min(measuredH || canvas.height / k, canvas.height / k);
    const pages = paginate(units, totalH, pageHeightPx);

    const logoData = await loadLogo(opts.logoUrl);
    const footerLeft =
      opts.footerText ??
      `Generated ${new Date().toLocaleDateString('en-ZA', {
        day: 'numeric', month: 'long', year: 'numeric',
      })} - Turnkey App`;

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
    const totalPages = pages.length + att.pages.length;

    pages.forEach(([y0, y1], idx) => {
      const sy = Math.max(0, Math.round(y0 * k));
      const ey = Math.min(canvas.height, Math.round(y1 * k));
      const sh = Math.max(1, ey - sy);

      const slice = document.createElement('canvas');
      slice.width = canvas.width;
      slice.height = sh;
      const ctx = slice.getContext('2d');
      if (!ctx) throw new Error('Could not prepare the PDF.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, slice.width, slice.height);
      ctx.drawImage(canvas, 0, sy, canvas.width, sh, 0, 0, canvas.width, sh);

      if (idx > 0) pdf.addPage('a4', 'portrait');
      pdf.addImage(
        slice.toDataURL('image/jpeg', 0.95), 'JPEG',
        MARGIN_X, CONTENT_TOP, CONTENT_W, (sh / k) * (CONTENT_W / measuredW)
      );
      drawHeaderFooter(pdf, idx + 1, totalPages, opts, logoData, footerLeft);
    });

    // Attachment pages: same header/footer, caption, then the file itself.
    att.pages.forEach((ap, i) => {
      pdf.addPage('a4', 'portrait');
      drawHeaderFooter(pdf, pages.length + i + 1, totalPages, opts, logoData, footerLeft);
      drawAttachmentCaption(pdf, ap.title, ap.sub);
      if (ap.kind === 'image') {
        const b = attachmentBox(ap.w, ap.h, 1e6);
        pdf.addImage(ap.data, 'JPEG', b.x, b.y, b.w, b.h);
        pdf.setDrawColor(...LIGHT);
        pdf.setLineWidth(0.75);
        pdf.rect(b.x, b.y, b.w, b.h);
      }
      // PDF attachments are placed onto these pages below (vector, stays sharp).
    });

    const pdfPageCount = att.pages.filter((p) => p.kind === 'pdf').length;
    if (pdfPageCount === 0) {
      pdf.save(fileName);
      return { skipped: att.skipped };
    }

    const PDFLib = await loadScript(PDFLIB_URL, 'PDFLib');
    const out = await PDFLib.PDFDocument.load(pdf.output('arraybuffer'));
    const outPages = out.getPages();

    // Embed each source PDF once, then draw its pages onto the reserved pages.
    const embeddedByPdf: any[][] = [];
    for (let i = 0; i < att.pdfs.length; i++) {
      const allPages = Array.from({ length: att.pdfs[i].pageCount }, (_, n) => n);
      embeddedByPdf[i] = await out.embedPdf(att.pdfs[i].bytes.slice(0), allPages);
    }
    att.pages.forEach((ap, i) => {
      if (ap.kind !== 'pdf') return;
      const emb = embeddedByPdf[ap.pdfIndex][ap.pageIndex];
      const page = outPages[pages.length + i];
      const b = attachmentBox(emb.width, emb.height, 2);
      const yBottom = PAGE_H - (b.y + b.h); // pdf-lib's origin is bottom-left
      page.drawPage(emb, { x: b.x, y: yBottom, width: b.w, height: b.h });
      page.drawRectangle({
        x: b.x, y: yBottom, width: b.w, height: b.h,
        borderColor: PDFLib.rgb(LIGHT[0] / 255, LIGHT[1] / 255, LIGHT[2] / 255),
        borderWidth: 0.75,
      });
    });

    const bytes: Uint8Array = await out.save();
    triggerDownload(new Blob([bytes], { type: 'application/pdf' }), fileName);
    return { skipped: att.skipped };
  } finally {
    document.body.removeChild(iframe);
  }
}
