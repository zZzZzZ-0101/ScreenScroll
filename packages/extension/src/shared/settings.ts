import {
  CAPTURE_WIDTHS,
  DEFAULT_FILENAME_TEMPLATE,
  DEFAULT_FOOTER,
  DEFAULT_PAGE_SETTINGS,
  EMPTY_BAND,
  FILTERS,
  NO_WATERMARK,
  PAPERS,
  type Watermark,
  type BandTemplate,
  type CaptureWidth,
  type ExportPreset,
  type FilterId,
  type PageSettings,
} from '@screenscroll/core';
import type { Imposition } from '@screenscroll/core/pdf';
import type { LangSetting } from './i18n';

/** Where a full-page capture starts: the top of the page, or where you are now. */
export type CaptureStart = 'top' | 'here';
/** Pacing and waiting per screen; faster is less patient with slow images. */
export type CaptureSpeed = 'careful' | 'normal' | 'fast';
/** Pixels per CSS px captured: the screen's own, or 2× / 3× for sharper output. */
export type Resolution = 'standard' | 'high' | 'max';
/** Text recognition in images: where the page has no text of its own, everywhere, or never. */
export type OcrMode = 'auto' | 'always' | 'off';
/** PDF image quality: from small files that still read well, to lossless. */

export interface CaptureSettings {
  start: CaptureStart;
  speed: CaptureSpeed;
  resolution: Resolution;
  /** Lay the page out at most this wide (CSS px) for whole-page captures; 0 = as it is. */
  width: CaptureWidth;
  /** Capture in the background: the page isn't scrolled (screens come from the debugger). */
  quiet: boolean;
}

/** Light, dark, or whatever the system uses. */
export type Theme = 'system' | 'light' | 'dark';

export interface Settings {
  page: PageSettings;
  /** PAGINATION §6: crop empty side margins automatically, or keep the full width. */
  crop: 'auto' | 'off';
  /** "Fewer pages ↔ cleaner breaks", 0…1. */
  breakStyle: number;
  filenameTemplate: string;
  /** UI §1: what happens after a capture. */
  afterCapture: 'studio' | 'pdf';
  /** What the Studio shows first: the capture as taken (like any screenshot tool), or pages. */
  studioStart: 'original' | 'pages';
  /** UI §3 Export tab: PDF options (PDF_OUTPUT §2–5). */
  pdf: PdfSettings;
  /** Saved captures older than this many days are deleted; 0 keeps them until deleted. */
  keepDays: number;
  /** In a document viewer (Drive, PDF previews), one PDF page per document page. */
  /** Use detected document pages without asking (off: everything captured is kept, and
   * found pages are offered). */
  autoSheets: boolean;
  /** Offer found document pages in the Studio (off: no card, a one-line way back). */
  sheetHints: boolean;
  /** Document pages as the original: no margins or page labels, paper matched to the page. */
  docOriginal: boolean;
  theme: Theme;
  /** Interface language: the browser's, English or Simplified Chinese. */
  language: LangSetting;
  capture: CaptureSettings;
  ocr: OcrMode;
  /** PDF quality (core `QUALITY`): image resolution cap and encoding. */
  exportPreset: ExportPreset;
  /** Mark up → Page: the user's own presets (defaults included, all removable). */
  presets: Presets;
}

export interface LabelPreset {
  name: string;
  band: BandTemplate;
}

export interface Presets {
  watermarks: string[];
  labels: LabelPreset[];
}

export const DEFAULT_PRESETS: Presets = {
  watermarks: ['CONFIDENTIAL', 'DRAFT', 'COPY', '机密', '仅供参考'],
  labels: [
    { name: 'Page number', band: { left: '', center: '', right: '{page}/{pages}' } },
    { name: 'Date + page', band: { left: '{date}', center: '', right: '{page}/{pages}' } },
    {
      name: 'Site + date + page',
      band: { left: '{domain} · {date}', center: '', right: '{page}/{pages}' },
    },
    { name: 'Title + page', band: { left: '{title}', center: '', right: '{page}/{pages}' } },
  ],
};

/** Presets are short lists; a cap keeps a corrupt or runaway list from swamping the panel. */
export const MAX_PRESETS = 40;

/** A label preset's name from its content, e.g. "{date} | {page}/{pages}". */
export function labelName(b: BandTemplate): string {
  return [b.left, b.center, b.right]
    .map((t) => t.trim())
    .filter(Boolean)
    .join(' | ');
}

export type OutputPresetId = 'print-a4' | 'share-small' | 'archive';

export interface OutputPresetSpec {
  id: OutputPresetId;
  label: string;
  summary: string;
  page: Partial<PageSettings>;
  exportPreset: ExportPreset;
  pdf: Partial<PdfSettings>;
}

/** One-click coordinated page, quality and PDF output presets for PagesPanel. */
export const OUTPUT_PRESETS: Record<OutputPresetId, OutputPresetSpec> = {
  'print-a4': {
    id: 'print-a4',
    label: 'Print A4',
    summary: 'A4 portrait, 10 mm margins, Balanced (300 dpi), searchable text and links.',
    page: {
      paper: 'A4',
      orientation: 'portrait',
      marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
      scale: 'fit',
    },
    exportPreset: 'balanced',
    pdf: {
      textLayer: true,
      links: true,
      outline: true,
      perSheet: 'single',
    },
  },
  'share-small': {
    id: 'share-small',
    label: 'Share small',
    summary: 'A4 fit, Compact (150 dpi), searchable text and links for smaller files.',
    page: {
      paper: 'A4',
      marginsMm: { top: 8, right: 8, bottom: 8, left: 8 },
      scale: 'fit',
    },
    exportPreset: 'compact',
    pdf: {
      textLayer: true,
      links: true,
      outline: true,
      perSheet: 'single',
    },
  },
  archive: {
    id: 'archive',
    label: 'Archive',
    summary: 'Lossless PNG, original filter, 10 mm margins, searchable text, links and bookmarks.',
    page: {
      marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
      scale: 'fit',
    },
    exportPreset: 'lossless',
    pdf: {
      filter: 'original',
      textLayer: true,
      links: true,
      outline: true,
      perSheet: 'single',
    },
  },
};

export const OUTPUT_PRESET_IDS: readonly OutputPresetId[] = ['print-a4', 'share-small', 'archive'];

/** Returns a partial Settings patch applying `id` while preserving unrelated PDF fields. */
export function applyOutputPreset(
  current: Settings,
  id: OutputPresetId,
): Pick<Settings, 'page' | 'exportPreset' | 'pdf'> {
  const preset = OUTPUT_PRESETS[id];
  return {
    page: {
      ...current.page,
      ...preset.page,
      marginsMm: preset.page.marginsMm
        ? { ...preset.page.marginsMm }
        : { ...current.page.marginsMm },
    },
    exportPreset: preset.exportPreset,
    pdf: {
      ...current.pdf,
      ...preset.pdf,
    },
  };
}

export interface PdfSettings {
  textLayer: boolean;
  links: boolean;
  outline: boolean;
  header: BandTemplate;
  footer: BandTemplate;
  /** Text across the pages (Mark up → Watermark); empty = none. */
  watermark: Watermark;
  /** Page filter (Mark up → Filter), like a scanner app's. */
  filter: FilterId;
  /** Pages per sheet of paper: one, two side by side, or a folded booklet. */
  perSheet: Imposition;
}

export const DEFAULT_PDF_SETTINGS: PdfSettings = {
  textLayer: true,
  links: true,
  outline: true,
  header: EMPTY_BAND,
  footer: DEFAULT_FOOTER,
  watermark: NO_WATERMARK,
  filter: 'original',
  perSheet: 'single',
};

/** Header/footer space is reserved only when the band has something to show. */
export function bandHeight(band: BandTemplate): number {
  return band.left.trim() || band.center.trim() || band.right.trim() ? 14 : 0;
}

export const DEFAULT_SETTINGS: Settings = {
  page: DEFAULT_PAGE_SETTINGS,
  crop: 'off',
  breakStyle: 0.5,
  filenameTemplate: DEFAULT_FILENAME_TEMPLATE,
  afterCapture: 'studio',
  studioStart: 'original',
  pdf: DEFAULT_PDF_SETTINGS,
  keepDays: 0,
  autoSheets: false,
  sheetHints: true,
  docOriginal: true,
  theme: 'system',
  language: 'auto',
  capture: { start: 'top', speed: 'normal', resolution: 'standard', width: 0, quiet: false },
  ocr: 'auto',
  exportPreset: 'balanced',
  presets: DEFAULT_PRESETS,
};

const KEY = 'settings';
const CROP_DEFAULT_V2 = 'cropDefaultV2';

export async function loadSettings(): Promise<Settings> {
  const bag = await chrome.storage.local.get([KEY, CROP_DEFAULT_V2]);
  const raw = bag[KEY];
  if (!bag[CROP_DEFAULT_V2]) {
    // One-time migration: the old default was crop: 'auto'; reset stored copies to 'off'
    // ("everything captured") once so upgrading users get the new default too.
    const next = normalizeSettings(isObject(raw) ? { ...raw, crop: 'off' } : raw);
    await chrome.storage.local.set({ [KEY]: next, [CROP_DEFAULT_V2]: true }).catch(() => undefined);
    return next;
  }
  return normalizeSettings(raw);
}

/**
 * Stored settings come from older versions, other devices' sync or hand edits: keep each
 * field only if it is valid, so one bad value never breaks the Studio.
 */
export function normalizeSettings(stored: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  const o = isObject(stored) ? stored : {};
  const page = isObject(o.page) ? o.page : {};
  const pdf = isObject(o.pdf) ? o.pdf : {};
  const margins = isObject(page.marginsMm) ? page.marginsMm : {};
  const cap = isObject(o.capture) ? o.capture : {};
  const mm = (v: unknown, def: number) => (num(v) && v >= 0 && v <= 100 ? v : def);
  const paper = page.paper;
  const validPaper =
    (typeof paper === 'string' && paper in PAPERS) ||
    (isObject(paper) && num(paper.w) && num(paper.h) && paper.w > 10 && paper.h > 10);
  return {
    page: {
      paper: validPaper ? (paper as PageSettings['paper']) : d.page.paper,
      orientation: page.orientation === 'landscape' ? 'landscape' : 'portrait',
      marginsMm: {
        top: mm(margins.top, d.page.marginsMm.top),
        right: mm(margins.right, d.page.marginsMm.right),
        bottom: mm(margins.bottom, d.page.marginsMm.bottom),
        left: mm(margins.left, d.page.marginsMm.left),
      },
      headerPt: d.page.headerPt,
      footerPt: d.page.footerPt,
      scale:
        page.scale === 'fit' || (num(page.scale) && page.scale >= 10 && page.scale <= 400)
          ? (page.scale as PageSettings['scale'])
          : d.page.scale,
    },
    crop: o.crop === 'auto' ? 'auto' : 'off',
    breakStyle: num(o.breakStyle) ? Math.max(0, Math.min(1, o.breakStyle)) : d.breakStyle,
    filenameTemplate:
      typeof o.filenameTemplate === 'string' ? o.filenameTemplate : d.filenameTemplate,
    afterCapture: o.afterCapture === 'pdf' ? 'pdf' : 'studio',
    studioStart: o.studioStart === 'pages' ? 'pages' : 'original',
    // A new key on purpose: the old automatic default (followSheets) is not carried over.
    autoSheets: o.autoSheets === true,
    sheetHints: o.sheetHints !== false,
    docOriginal: o.docOriginal !== false,
    theme: o.theme === 'light' || o.theme === 'dark' ? o.theme : 'system',
    language: o.language === 'en' || o.language === 'zh-CN' ? o.language : 'auto',
    capture: {
      start: cap.start === 'here' ? 'here' : 'top',
      speed: cap.speed === 'careful' || cap.speed === 'fast' ? cap.speed : 'normal',
      resolution:
        cap.resolution === 'high' || cap.resolution === 'max' ? cap.resolution : 'standard',
      width: CAPTURE_WIDTHS.find((w) => w === cap.width) ?? 0,
      quiet: cap.quiet === true,
    },
    ocr: o.ocr === 'always' || o.ocr === 'off' ? o.ocr : 'auto',
    exportPreset:
      o.exportPreset === 'compact' || o.exportPreset === 'best' || o.exportPreset === 'lossless'
        ? o.exportPreset
        : 'balanced',
    keepDays: num(o.keepDays) && o.keepDays >= 0 && o.keepDays <= 3650 ? Math.round(o.keepDays) : 0,
    presets: presets(o.presets),
    pdf: {
      textLayer: typeof pdf.textLayer === 'boolean' ? pdf.textLayer : d.pdf.textLayer,
      links: typeof pdf.links === 'boolean' ? pdf.links : d.pdf.links,
      outline: typeof pdf.outline === 'boolean' ? pdf.outline : d.pdf.outline,
      header: band(pdf.header, d.pdf.header),
      footer: band(pdf.footer, d.pdf.footer),
      watermark: watermark(pdf.watermark),
      filter: FILTERS.some((f) => f.id === pdf.filter) ? (pdf.filter as FilterId) : 'original',
      perSheet: pdf.perSheet === '2up' || pdf.perSheet === 'booklet' ? pdf.perSheet : 'single',
    },
  };
}

function presets(v: unknown): Presets {
  if (!isObject(v)) return DEFAULT_PRESETS;
  const watermarks = Array.isArray(v.watermarks)
    ? [
        ...new Set(v.watermarks.filter((t): t is string => typeof t === 'string' && !!t.trim())),
      ].slice(0, MAX_PRESETS)
    : DEFAULT_PRESETS.watermarks;
  const labels = Array.isArray(v.labels)
    ? v.labels
        .filter(isObject)
        .map((l) => ({
          name: typeof l.name === 'string' ? l.name : '',
          band: band(l.band, EMPTY_BAND),
        }))
        .filter((l) => l.name.trim() && labelName(l.band))
        .slice(0, MAX_PRESETS)
    : DEFAULT_PRESETS.labels;
  return { watermarks, labels };
}

function watermark(v: unknown): Watermark {
  if (!isObject(v)) return NO_WATERMARK;
  const n = (x: unknown, lo: number, hi: number, def: number) =>
    num(x) && x >= lo && x <= hi ? x : def;
  return {
    text: typeof v.text === 'string' ? v.text : '',
    opacity: n(v.opacity, 0.03, 0.8, NO_WATERMARK.opacity),
    sizePt: n(v.sizePt, 8, 200, NO_WATERMARK.sizePt),
    angle: n(v.angle, -90, 90, NO_WATERMARK.angle),
    color:
      typeof v.color === 'string' && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : NO_WATERMARK.color,
    pages: typeof v.pages === 'string' ? v.pages : 'all',
  };
}

function band(v: unknown, def: BandTemplate): BandTemplate {
  if (!isObject(v)) return def;
  const str = (x: unknown) => (typeof x === 'string' ? x : '');
  return { left: str(v.left), center: str(v.center), right: str(v.right) };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Per-screen timing for each speed. Chrome allows two screenshots a second (500 ms). */
export const SPEED_TIMING: Record<
  CaptureSpeed,
  { intervalMs: number; settleMs: number; frameImageWaitMs: number; pageImageWaitMs: number }
> = {
  careful: { intervalMs: 700, settleMs: 400, frameImageWaitMs: 3000, pageImageWaitMs: 8000 },
  normal: { intervalMs: 550, settleMs: 150, frameImageWaitMs: 1500, pageImageWaitMs: 5000 },
  fast: { intervalMs: 505, settleMs: 60, frameImageWaitMs: 600, pageImageWaitMs: 2000 },
};

export const RESOLUTION_SCALE: Record<Resolution, number> = { standard: 1, high: 2, max: 3 };

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await loadSettings()), ...patch };
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}

/** Settings backup (M7): every setting and preset, as a small JSON file. */
export function settingsFile(s: Settings): string {
  return JSON.stringify({ app: 'ScreenScroll', kind: 'settings', version: 1, settings: s }, null, 2);
}

/**
 * Reads a settings backup. Each value is checked as stored settings are (unknown or invalid
 * ones fall back to the default), so an old or hand-edited file can't break anything.
 */
export function readSettingsFile(text: string): Settings {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    throw new Error('This file is not a ScreenScroll settings file.');
  }
  if (!isObject(o) || o.app !== 'ScreenScroll' || o.kind !== 'settings' || !isObject(o.settings))
    throw new Error('This file is not a ScreenScroll settings file.');
  return normalizeSettings(o.settings);
}
