import {
  EXPORT_PRESETS,
  FILTERS,
  PAPERS,
  QUALITY,
  confidentReading,
  gridOf,
  printedTextSize,
  type BreakCheck,
  type ExportPreset,
  type FilterId,
  type PaperId,
  type SheetCandidate,
  type SheetGrid,
  type SheetLayout,
} from '@screenscroll/core';
import {
  ChevronRight,
  GripHorizontal,
  Info,
  MousePointerClick,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  DEFAULT_PRESETS,
  MAX_PRESETS,
  OUTPUT_PRESETS,
  OUTPUT_PRESET_IDS,
  applyOutputPreset,
  labelName,
  type OutputPresetId,
  type Presets,
  type Settings,
} from '@/shared/settings';
import type { SeamInfo } from '@/studio/engine/analysis';
import type { Edits } from '../App';
import { t, t as tr, tMsg } from '@/shared/i18n';

const field = 'flex items-center justify-between gap-2 py-1';
const control =
  'rounded-md border border-neutral-300 bg-white px-2 py-1 focus-visible:outline-2 focus-visible:outline-accent dark:border-neutral-700 dark:bg-neutral-900';
export const button =
  'rounded-md border border-neutral-300 px-2 py-1 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800';
const aside = 'h-full overflow-y-auto p-3';

interface PagesProps {
  settings: Settings;
  onSettings: (patch: Partial<Settings>) => void;
  filename: string;
  cropped: boolean;
  /** Pages of a document viewer found in the capture, or null. */
  sheetCount: number | null;
  sheets: SheetsCardProps;
  /** Median text size of the page (px) and the content width, for the printed size. */
  text: { fontPx: number; contentWidth: number } | null;
  /** Raw and effective (after quality cap) DPI on paper. */
  dpi: { raw: number; effective: number } | null;
  /** Estimated PDF size in bytes, or null while it is computed. */
  estimate: number | null;
  ocr: OcrCardProps;
  /** Opens Breaks, where each break can be moved, added or removed. */
  onBreaks?: () => void;
}

export interface OcrCardProps {
  /** Pages (1-based) that have no text of their own and will be read. */
  pages: number[];
  ready: boolean;
  /** Bytes to download for the model. */
  size: number;
  downloading: { done: number; total: number } | null;
  /** Cached line count when pages have already been read, or null before reading. */
  readCount: number | null;
  reading: { done: number; total: number } | null;
  error: string | null;
  onDownload: () => void;
  onRead: () => void;
  onCopyText?: () => void;
}

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

/**
 * Pages without text of their own (a document viewer's page images, a canvas) can be made
 * searchable by reading them. The model is fetched once, when the user asks, then kept.
 */
function OcrCard({ o }: { o: OcrCardProps }) {
  if (!o.pages.length) return null;
  const list = o.pages.length > 6 ? `${o.pages.slice(0, 6).join(', ')}…` : o.pages.join(', ');
  return (
    <div
      className="mb-2 rounded-md border border-accent/40 bg-accent/5 p-2"
      data-testid="ocr"
      role="group"
      aria-label={t('Text recognition')}
    >
      <p className="font-medium">
        {o.pages.length === 1
          ? t('1 page without text of its own')
          : t('{n} pages without text of their own', { n: o.pages.length })}
      </p>
      <p className="text-[12px] text-neutral-600 dark:text-neutral-300">
        {t('Pages {list}.', { list })}
      </p>
      {o.ready ? (
        <>
          <p className="pt-1 text-[12px]">
            {t('Their text is read when you save, so the PDF can be searched.')}
          </p>
          {o.reading ? (
            <p className="pt-1 text-[12px] text-neutral-600 dark:text-neutral-300">
              {t('Reading page {a} of {b}…', { a: o.reading.done, b: o.reading.total })}
            </p>
          ) : (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {o.readCount !== null && (
                <span className="text-[12px] text-neutral-600 dark:text-neutral-300">
                  {t('Read: {n} lines.', { n: o.readCount })}
                </span>
              )}
              <button type="button" onClick={o.onRead} className={button}>
                {o.readCount !== null ? t('Read again') : t('Read pages now')}
              </button>
              {o.readCount !== null && o.readCount > 0 && o.onCopyText && (
                <button type="button" onClick={o.onCopyText} className={button}>
                  {t('Copy recognized text')}
                </button>
              )}
            </div>
          )}
        </>
      ) : o.downloading ? (
        <div className="pt-1">
          <progress
            className="w-full accent-[#0e7c7b]"
            max={o.downloading.total}
            value={o.downloading.done}
            aria-label={t('Downloading the text recognition model')}
          />
          <p className="text-[12px] text-neutral-500">
            {t('{done} of {total}', {
              done: mb(o.downloading.done),
              total: mb(o.downloading.total),
            })}
          </p>
        </div>
      ) : (
        <>
          <p className="pt-1 text-[12px] text-neutral-600 dark:text-neutral-300">
            {t(
              'To make them searchable, ScreenScroll can read them on this computer. It needs a text recognition model (PP-OCRv6, {size}), downloaded once from an npm mirror and checked; nothing of yours is sent.',
              { size: mb(o.size) },
            )}
          </p>
          <button type="button" onClick={o.onDownload} className={`${button} mt-1`}>
            {t('Download model ({size})', { size: mb(o.size) })}
          </button>
        </>
      )}
      {o.error && (
        <p role="alert" className="pt-1 text-[12px] text-red-700 dark:text-red-300">
          {o.error}
        </p>
      )}
    </div>
  );
}

export interface SheetsCardProps {
  detected: SheetLayout | null;
  /** Ranked readings of the capture as pages, best first (empty for ordinary pages). */
  readings: SheetCandidate[];
  grid: SheetGrid | null;
  /** Pages the current choice makes. */
  pages: number;
  /** Capture width, CSS px. */
  width: number;
  /** What the pages are made from: everything captured, found pages, or pages by hand. */
  mode: 'original' | 'auto' | 'grid';
  onMode: (m: 'original' | 'auto') => void;
  /** Whether found pages are offered at all (Settings; reversible from the card). */
  hints: boolean;
  onHints: (on: boolean) => void;
  /** "As the original": the setting, and the paper it matched (when pages are followed). */
  docOriginal: boolean;
  original: string | null;
  onOriginal: (on: boolean) => void;
  /** Sets the pages by hand (mode becomes "grid"). */
  onGrid: (g: SheetGrid) => void;
  /** The document's own page numbers, when found, and what to do with them. */
  numbers: { first: number; last: number; total: number | null } | null;
  /** Running headers and footers found (their text). */
  running: string[];
  numberChoice: { hide?: boolean; renumber?: boolean; hideRunning?: boolean };
  onNumbers: (c: { hide?: boolean; renumber?: boolean; hideRunning?: boolean }) => void;
}

/** Field, short label, full name (accessible name and tooltip). */
const GRID_FIELDS: [keyof SheetGrid, string, string][] = [
  ['top', 'Top', 'First page top (y)'],
  ['height', 'Height', 'Page height'],
  ['gap', 'Gap', 'Gap between pages'],
  ['x0', 'Left', 'Left edge (x)'],
  ['x1', 'Right', 'Right edge (x)'],
];

/**
 * Document pages (a PDF or document viewer) are a suggestion, never a cut the user didn't
 * ask for: by default everything captured is kept, and the card offers the found pages
 * (each reading with its probability), adjusting them, setting pages from scratch, and
 * hiding the suggestion. Every choice is one click back (and on the undo stack).
 */
function SheetsCard(props: SheetsCardProps) {
  const [editing, setEditing] = useState(false);
  const found = !!props.detected || props.readings.length > 0;
  // "Found pages" with nothing found is everything captured (what planPages does too).
  const p = props.mode === 'auto' && !found ? { ...props, mode: 'original' as const } : props;
  const sameGrid = (a: SheetGrid | null, b: SheetGrid | null) =>
    !!a &&
    !!b &&
    (['x0', 'x1', 'top', 'height', 'gap'] as const).every((k) => Math.abs(a[k] - b[k]) < 0.5);
  const chosen =
    p.mode === 'original'
      ? 'original'
      : p.mode === 'auto'
        ? 'auto'
        : (p.readings.find((r) => sameGrid(r.grid, p.grid))?.id ?? 'hand');
  // The found pages: the gaps reading has no grid of its own, it *is* the automatic result,
  // so it isn't listed twice.
  const autoReading = p.detected ? p.readings.find((r) => !r.grid) : confidentReading(p.readings);
  const auto = p.detected ? t('found from the gaps') : autoReading ? t(autoReading.label) : null;
  // Readings under 5 % say nothing; one stays listed while it is the one chosen.
  const others = p.readings.filter(
    (r) => r.grid && (r.probability >= 0.05 || sameGrid(r.grid, p.grid)),
  );
  // Pages set by hand stay one click away after choosing something else.
  const handGrid = p.grid && !p.readings.some((r) => sameGrid(r.grid, p.grid)) ? p.grid : null;
  const fromAuto = (): SheetGrid | null =>
    p.grid ??
    (p.detected ? gridOf(p.detected) : (autoReading?.grid ?? p.readings[0]?.grid ?? null));
  const fromScratch = (): SheetGrid => ({
    x0: 0,
    x1: p.width,
    top: 0,
    height: Math.round(p.width * Math.SQRT2),
    gap: 0,
  });

  if (!p.hints && p.mode === 'original')
    return found ? (
      <p className="mb-2 text-[12px] text-neutral-500" data-testid="sheets-hidden">
        {t('Document pages found, suggestion hidden.')}{' '}
        <button
          type="button"
          className="underline hover:text-accent"
          onClick={() => p.onHints(true)}
        >
          {t('Show')}
        </button>
      </p>
    ) : null;
  if (!found && p.mode === 'original' && !editing)
    return (
      <button
        type="button"
        className={`${button} mb-2 w-full`}
        onClick={() => {
          p.onGrid(fromScratch());
          setEditing(true);
        }}
      >
        {t('A document? Set its pages by hand')}
      </button>
    );
  const g = p.grid;
  return (
    <div className="mb-2 rounded-md border border-accent/40 bg-accent/5 p-2" data-testid="sheets">
      <p className="flex items-center justify-between gap-1 font-medium">
        <span>
          {p.detected || confidentReading(p.readings)
            ? t('Document pages found')
            : found
              ? t('Could be document pages')
              : t('Document pages')}
        </span>
        <span className="flex items-center gap-1 font-normal text-neutral-500">
          {p.mode !== 'original' && t('{n} pages', { n: p.pages })}
          {p.mode === 'original' && (
            <button
              type="button"
              aria-label={t('Hide this suggestion')}
              title={t('Hide this suggestion (Settings, or the line left here, bring it back)')}
              className="rounded px-1 hover:bg-neutral-200 dark:hover:bg-neutral-800"
              onClick={() => p.onHints(false)}
            >
              ×
            </button>
          )}
        </span>
      </p>
      <div role="radiogroup" aria-label={t('What to save')} className="pt-1">
        <label className="flex items-center gap-2 py-0.5">
          <input
            type="radio"
            name="reading"
            checked={chosen === 'original'}
            onChange={() => {
              p.onMode('original');
              setEditing(false);
            }}
            className="accent-[#0e7c7b]"
          />
          <span className="min-w-0 flex-1">
            {t('Everything I captured')}
            <span className="text-neutral-500"> · {t('nothing cut')}</span>
          </span>
        </label>
        {auto && (
          <label className="flex items-center gap-2 py-0.5">
            <input
              type="radio"
              name="reading"
              checked={chosen === 'auto'}
              onChange={() => {
                p.onMode('auto');
                setEditing(false);
              }}
              className="accent-[#0e7c7b]"
            />
            <span className="min-w-0 flex-1 truncate">
              {t('Document pages')}
              <span className="text-neutral-500"> · {auto}</span>
            </span>
            {autoReading && (
              <span className="font-mono text-[11px] text-neutral-600 dark:text-neutral-300">
                {Math.round(autoReading.probability * 100)}%
              </span>
            )}
          </label>
        )}
        {others.map((r) => (
          <label
            key={r.id}
            className="flex items-center gap-2 py-0.5"
            title={`Fit ${r.fit.toFixed(3)}: rows between pages that are background × rows inside pages that are not`}
          >
            <input
              type="radio"
              name="reading"
              checked={chosen === r.id}
              onChange={() => p.onGrid(r.grid!)}
              className="accent-[#0e7c7b]"
            />
            <span className="min-w-0 flex-1 truncate">
              {t(r.label)}
              <span className="text-neutral-500">
                {' '}
                · {r.layout.sheets.length} × {Math.round(r.grid!.height)} px
              </span>
            </span>
            <span className="font-mono text-[11px] text-neutral-600 dark:text-neutral-300">
              {Math.round(r.probability * 100)}%
            </span>
          </label>
        ))}
        {handGrid && (
          <label className="flex items-center gap-2 py-0.5">
            <input
              type="radio"
              name="reading"
              checked={chosen === 'hand'}
              onChange={() => p.onGrid(handGrid)}
              className="accent-[#0e7c7b]"
            />
            <span className="flex-1">{t('Set by hand')}</span>
          </label>
        )}
      </div>
      {p.mode !== 'original' && (
        <label
          className="flex items-start gap-2 pt-1 text-neutral-600 dark:text-neutral-300"
          title={t('No margins, no page labels, and the paper that matches the page’s shape.')}
        >
          <input
            type="checkbox"
            checked={p.docOriginal}
            onChange={(e) => p.onOriginal(e.target.checked)}
            className="mt-0.5 accent-[#0e7c7b]"
          />
          <span>
            {t('As the original')}
            {p.docOriginal && p.original && (
              <span className="text-neutral-500"> · {t(p.original)}</span>
            )}
          </span>
        </label>
      )}
      {p.mode !== 'original' && p.numbers && (
        <div className="pt-1 text-neutral-600 dark:text-neutral-300" data-testid="page-numbers">
          <p className="text-[12px]">
            {p.numbers.total
              ? t('Page numbers found: {a}–{b} of {n}', {
                  a: p.numbers.first,
                  b: p.numbers.last,
                  n: p.numbers.total,
                })
              : t('Page numbers found: {a}–{b}', { a: p.numbers.first, b: p.numbers.last })}
          </p>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={!!p.numberChoice.hide}
              onChange={(e) => p.onNumbers({ ...p.numberChoice, hide: e.target.checked })}
              className="accent-[#0e7c7b]"
            />
            {t('Hide them')}
          </label>
          <label
            className="flex items-center gap-2"
            title={t('Write each page’s place in this capture instead, in the same words')}
          >
            <input
              type="checkbox"
              checked={!!p.numberChoice.renumber}
              onChange={(e) => p.onNumbers({ ...p.numberChoice, renumber: e.target.checked })}
              className="accent-[#0e7c7b]"
            />
            {t('Number from 1')}
          </label>
        </div>
      )}
      {p.mode !== 'original' && p.running.length > 0 && (
        <div className="pt-1 text-neutral-600 dark:text-neutral-300" data-testid="running-lines">
          <p className="truncate text-[12px]" title={p.running.join('\n')}>
            {t('Repeated on every page: {text}', {
              text: p.running.map((r) => `“${r}”`).join(', '),
            })}
          </p>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={!!p.numberChoice.hideRunning}
              onChange={(e) => p.onNumbers({ ...p.numberChoice, hideRunning: e.target.checked })}
              className="accent-[#0e7c7b]"
            />
            {t('Hide headers and footers')}
          </label>
        </div>
      )}
      {!editing ? (
        <div className="mt-1 flex gap-1">
          {found && (
            <button
              type="button"
              className={`${button} flex-1`}
              title={t('Start from the found pages and change any number')}
              onClick={() => {
                const start = fromAuto();
                if (start) p.onGrid(start);
                setEditing(true);
              }}
            >
              {t('Adjust pages')}
            </button>
          )}
          <button
            type="button"
            className={`${button} flex-1`}
            title={t('Start from one A4-shaped page at the top and set every number yourself')}
            onClick={() => {
              p.onGrid(fromScratch());
              setEditing(true);
            }}
          >
            {t('By hand')}
          </button>
        </div>
      ) : (
        g && (
          <div className="mt-1 border-t border-accent/30 pt-1" data-testid="sheet-grid">
            <p className="pb-1 text-[12px] text-neutral-500">
              {t('CSS px of the capture. The pages update as you change a number.')}
            </p>
            {GRID_FIELDS.map(([k, label, name]) => (
              <div key={k} className="flex items-center justify-between gap-1 py-0.5" title={name}>
                <span className="text-neutral-600 dark:text-neutral-300">{label}</span>
                <span className="flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={`${name} −1`}
                    className="h-6 w-6 rounded border border-neutral-300 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                    onClick={() => p.onGrid({ ...g, [k]: Math.max(0, Math.round(g[k]) - 1) })}
                  >
                    −
                  </button>
                  <input
                    type="number"
                    aria-label={name}
                    min={0}
                    step={1}
                    value={Math.round(g[k])}
                    onChange={(e) => {
                      const v = e.target.valueAsNumber;
                      if (Number.isFinite(v)) p.onGrid({ ...g, [k]: v });
                    }}
                    className={`${control} w-16 py-0.5 text-right font-mono text-[11px]`}
                  />
                  <button
                    type="button"
                    aria-label={`${name} +1`}
                    className="h-6 w-6 rounded border border-neutral-300 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                    onClick={() => p.onGrid({ ...g, [k]: Math.round(g[k]) + 1 })}
                  >
                    +
                  </button>
                </span>
              </div>
            ))}
            <div className="flex flex-wrap gap-1 pt-1">
              <button type="button" className={button} onClick={() => setEditing(false)}>
                {t('Done')}
              </button>
              {auto && (
                <button
                  type="button"
                  className={button}
                  onClick={() => {
                    p.onMode('auto');
                    setEditing(false);
                  }}
                >
                  {t('Back to found pages')}
                </button>
              )}
              <button
                type="button"
                className={button}
                onClick={() => {
                  p.onMode('original');
                  setEditing(false);
                }}
              >
                {t('Everything I captured')}
              </button>
            </div>
          </div>
        )
      )}
    </div>
  );
}

/** Below this the PDF needs zooming to read (books use 9–11 pt). */
const SMALL_PT = 8;

/**
 * How big the text comes out on paper (text px × scale), and when it is small, what would
 * make it bigger: turning the paper (now) or a narrower page width (next capture).
 */
function TextSizeCard(p: {
  fontPx: number;
  contentWidth: number;
  settings: Settings;
  onSettings: (patch: Partial<Settings>) => void;
  /** Kept by the panel: the card moves between Suggestions and Paper as the size changes,
   * and the fix it applied must stay undoable after the move. */
  undo: Partial<Settings> | null;
  setUndo: (u: Partial<Settings> | null) => void;
}) {
  const page = p.settings.page;
  const size = printedTextSize(p.fontPx, page, p.contentWidth);
  const pt = (n: number) => `${n.toFixed(1)} pt`;
  // A fix offered here can be taken back here, even after the card has shrunk to one line.
  const { undo, setUndo } = p;
  const apply = (patch: Partial<Settings>, before: Partial<Settings>) => {
    setUndo(before);
    p.onSettings(patch);
  };
  const undoButton = undo && (
    <button
      type="button"
      className="ml-1 underline decoration-dotted hover:text-accent"
      onClick={() => {
        p.onSettings(undo);
        setUndo(null);
      }}
    >
      {t('Undo')}
    </button>
  );
  const how = `${p.fontPx.toFixed(0)} px text × ${(size.pt / p.fontPx).toFixed(2)} (paper width ÷ ${Math.round(p.contentWidth)} px)`;
  if (size.pt >= SMALL_PT)
    return (
      <p className="mb-2 text-[12px] text-neutral-500" title={how} data-testid="text-size">
        {t('Text prints at {pt}', { pt: pt(size.pt) })}
        {undoButton}
      </p>
    );
  const narrowSet = p.settings.capture.width === 1000;
  return (
    <div
      className="mb-2 rounded-md border border-amber-300 bg-amber-50 p-2 dark:border-amber-700 dark:bg-amber-950"
      data-testid="text-size"
    >
      <p className="font-medium" title={how}>
        {t('Text prints at {pt}: small', { pt: pt(size.pt) })}
      </p>
      <p className="pb-1 text-[12px] text-neutral-600 dark:text-neutral-300">
        {t('The page is {w} px wide, so it is scaled down to fit the paper.', {
          w: Math.round(p.contentWidth),
        })}{' '}
        {t('Books use 9–11 pt.')}
      </p>
      <div className="flex flex-wrap gap-1">
        {size.turnedPt > size.pt && (
          <button
            type="button"
            className={button}
            onClick={() =>
              apply(
                {
                  page: {
                    ...page,
                    orientation: page.orientation === 'landscape' ? 'portrait' : 'landscape',
                  },
                },
                { page },
              )
            }
          >
            {t('{option}: {pt}', {
              option: t(page.orientation === 'landscape' ? 'Portrait' : 'Landscape'),
              pt: pt(size.turnedPt),
            })}
          </button>
        )}
        {size.narrowPt !== null && !narrowSet && (
          <button
            type="button"
            className={button}
            title={t('Settings → Page width: the next capture lays the page out 1000 px wide')}
            onClick={() =>
              apply(
                { capture: { ...p.settings.capture, width: 1000 } },
                { capture: p.settings.capture },
              )
            }
          >
            {t('{option}: {pt}', { option: t('Page width 1000 px'), pt: pt(size.narrowPt) })}
          </button>
        )}
        {undoButton}
      </div>
      {narrowSet && size.narrowPt !== null && (
        <p className="pt-1 text-[12px] text-neutral-600 dark:text-neutral-300">
          {t('Page width is 1000 px: capture the page again to use it.')}
        </p>
      )}
    </div>
  );
}

/**
 * Pages mode (UI §3, distilled): the three choices that change what the pages look like,
 * with everything else folded under "More options".
 */
export function PagesPanel(p: PagesProps) {
  const page = p.settings.page;
  const paperId = typeof page.paper === 'string' ? page.paper : 'custom';
  const margin = page.marginsMm.top;
  const [more, setMore] = useState(() => readFlag('sp-more-options'));
  // Filter, labels and watermark change how the PDF's pages look: they belong here.
  const [look, setLook] = useState(() => readFlag('sp-page-look'));
  const [presetUndo, setPresetUndo] = useState<{
    id: OutputPresetId;
    before: Pick<Settings, 'page' | 'exportPreset' | 'pdf'>;
  } | null>(null);

  const choosePreset = (id: OutputPresetId) => {
    setPresetUndo({
      id,
      before: { page: p.settings.page, exportPreset: p.settings.exportPreset, pdf: p.settings.pdf },
    });
    p.onSettings(applyOutputPreset(p.settings, id));
  };

  // Suggestions: what ScreenScroll noticed and can do, folded to one line each until asked
  // for, so the panel opens on the few choices every PDF needs (user, 2026-12-03).
  const sheetsFound = !!p.sheets.detected || p.sheets.readings.length > 0;
  const small =
    p.text && printedTextSize(p.text.fontPx, page, p.text.contentWidth).pt < SMALL_PT
      ? printedTextSize(p.text.fontPx, page, p.text.contentWidth).pt
      : null;
  const hints: string[] = [];
  if (p.ocr.pages.length)
    hints.push(
      t(p.ocr.pages.length === 1 ? '{n} page without text of its own' : '{n} pages without text of their own', {
        n: p.ocr.pages.length,
      }),
    );
  if (sheetsFound)
    hints.push(p.sheets.detected ? t('Document pages found') : t('Could be document pages'));
  if (small !== null) hints.push(t('Text prints at {pt}: small', { pt: `${small.toFixed(1)} pt` }));
  const [openHints, setOpenHints] = useState(() => readFlag('sp-suggestions'));
  const [textUndo, setTextUndo] = useState<Partial<Settings> | null>(null);
  const toggleHints = (on: boolean) => {
    setOpenHints(on);
    writeFlag('sp-suggestions', on);
  };

  return (
    <aside className={aside} aria-label={t('Page setup')}>
      {hints.length > 0 && (
        <section className="mb-3" data-testid="suggestions" aria-label={t('Suggestions')}>
          <button
            type="button"
            aria-expanded={openHints}
            onClick={() => toggleHints(!openHints)}
            className="flex w-full items-center gap-1 pb-1 text-left font-semibold focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ChevronRight
              aria-hidden
              size={14}
              className={`transition-transform ${openHints ? 'rotate-90' : ''}`}
            />
            {t('Suggestions')}
            <span className="rounded-full bg-amber-100 px-1.5 text-[11px] font-medium text-amber-900 dark:bg-amber-900 dark:text-amber-100">
              {hints.length}
            </span>
          </button>
          {openHints ? (
            <>
              <OcrCard o={p.ocr} />
              {sheetsFound && <SheetsCard {...p.sheets} />}
              {small !== null && p.text && (
                <TextSizeCard
                  {...p.text}
                  settings={p.settings}
                  onSettings={p.onSettings}
                  undo={textUndo}
                  setUndo={setTextUndo}
                />
              )}
            </>
          ) : (
            <ul className="space-y-0.5">
              {hints.map((h) => (
                <li key={h}>
                  <button
                    type="button"
                    onClick={() => toggleHints(true)}
                    className="w-full truncate rounded px-1.5 py-0.5 text-left text-[12px] text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                  >
                    · {h}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <h2 className="pb-1 font-semibold">{t('Paper')}</h2>
      <div className="mb-2" data-testid="output-presets">
        <div className="flex items-center justify-between pb-1">
          <span className="text-[12px] text-neutral-500">{t('Presets')}</span>
          {presetUndo && (
            <button
              type="button"
              data-testid="preset-undo"
              className="text-[12px] text-accent underline decoration-dotted hover:text-accent-strong"
              onClick={() => {
                p.onSettings(presetUndo.before);
                setPresetUndo(null);
              }}
            >
              {t('Undo')}
            </button>
          )}
        </div>
        <div role="group" aria-label={t('Output presets')} className="flex flex-wrap gap-1">
          {OUTPUT_PRESET_IDS.map((id) => {
            const spec = OUTPUT_PRESETS[id];
            const active = presetUndo?.id === id;
            return (
              <button
                key={id}
                type="button"
                data-preset={id}
                title={t(spec.summary)}
                onClick={() => choosePreset(id)}
                className={`rounded-md border px-2 py-0.5 text-[12px] focus-visible:outline-2 focus-visible:outline-accent ${
                  active
                    ? 'border-accent bg-accent/10 font-medium text-accent'
                    : 'border-neutral-300 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800'
                }`}
              >
                {t(spec.label)}
              </button>
            );
          })}
        </div>
      </div>
      <label className={field}>
        {t('Size')}
        <select
          aria-label={t('Paper')}
          className={control}
          value={paperId}
          onChange={(e) => p.onSettings({ page: { ...page, paper: e.target.value as PaperId } })}
        >
          {Object.keys(PAPERS).map((id) => (
            <option key={id}>{id}</option>
          ))}
          {paperId === 'custom' && <option value="custom">{t('Custom')}</option>}
        </select>
      </label>
      <div className={field}>
        <span id="orient">{t('Orientation')}</span>
        <div role="radiogroup" aria-labelledby="orient" className="flex gap-1">
          {(
            [
              ['portrait', 'Portrait', RectangleVertical],
              ['landscape', 'Landscape', RectangleHorizontal],
            ] as const
          ).map(([o, label, Icon]) => (
            <button
              key={o}
              type="button"
              role="radio"
              aria-checked={page.orientation === o}
              aria-label={t(label)}
              title={t(label)}
              onClick={() => p.onSettings({ page: { ...page, orientation: o } })}
              className={`${button} ${page.orientation === o ? 'border-accent bg-accent/10 text-accent' : ''}`}
            >
              <Icon aria-hidden size={16} />
            </button>
          ))}
        </div>
      </div>
      {p.text && small === null && (
        <TextSizeCard
                  {...p.text}
                  settings={p.settings}
                  onSettings={p.onSettings}
                  undo={textUndo}
                  setUndo={setTextUndo}
                />
      )}
      {!sheetsFound && <SheetsCard {...p.sheets} />}
      <div className="mt-2 border-t border-neutral-200 py-2 dark:border-neutral-800">
        <label htmlFor="style" className="block pb-1 font-semibold">
          {t('Page breaks')}
        </label>
        <input
          id="style"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={p.settings.breakStyle}
          onChange={(e) => p.onSettings({ breakStyle: Number(e.target.value) })}
          className="w-full accent-[#0e7c7b]"
          aria-valuetext={
            p.settings.breakStyle < 0.35
              ? t('Fewer pages')
              : p.settings.breakStyle > 0.65
                ? t('Cleaner breaks')
                : t('Balanced')
          }
        />
        <div className="flex justify-between text-[12px] text-neutral-500">
          <span>{t('Fewer pages')}</span>
          <span>{t('Cleaner breaks')}</span>
        </div>
        {p.onBreaks && (
          <button
            type="button"
            onClick={p.onBreaks}
            className="mt-1 text-[12px] text-accent underline-offset-2 hover:underline"
          >
            {t('Fine-tune each break →')}
          </button>
        )}
      </div>

      <p className="py-1 text-neutral-500" data-testid="estimate">
        {p.estimate === null
          ? t('PDF size: estimating')
          : t('PDF size: about {size}', { size: formatBytes(p.estimate) })}
      </p>

      <button
        type="button"
        aria-expanded={look}
        onClick={() => {
          setLook(!look);
          writeFlag('sp-page-look', !look);
        }}
        className="mt-2 flex w-full items-center gap-1 border-t border-neutral-200 pt-2 text-left font-semibold focus-visible:outline-2 focus-visible:outline-accent dark:border-neutral-800"
      >
        <ChevronRight
          aria-hidden
          size={14}
          className={`transition-transform ${look ? 'rotate-90' : ''}`}
        />
        <span className="whitespace-nowrap">{t('Page look')}</span>
        <span className="min-w-0 truncate font-normal text-[12px] text-neutral-500">
          {t('filter, header and footer, watermark')}
        </span>
      </button>
      {look && (
        <div className="pt-1">
          <PageMarkPanel settings={p.settings} onSettings={p.onSettings} bare />
        </div>
      )}
      <button
        type="button"
        aria-expanded={more}
        onClick={() => {
          setMore(!more);
          writeFlag('sp-more-options', !more);
        }}
        className="mt-2 flex w-full items-center gap-1 border-t border-neutral-200 pt-2 text-left font-medium focus-visible:outline-2 focus-visible:outline-accent dark:border-neutral-800"
      >
        <ChevronRight
          aria-hidden
          size={14}
          className={`transition-transform ${more ? 'rotate-90' : ''}`}
        />
        {t('More options')}
      </button>
      {more && (
        <div className="pt-1">
          <div className={field}>
            <span id="per-sheet">{t('Pages per sheet')}</span>
            <div role="radiogroup" aria-labelledby="per-sheet" className="flex gap-1">
              {(
                [
                  ['single', 'One'],
                  ['2up', 'Two'],
                  ['booklet', 'Booklet'],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={p.settings.pdf.perSheet === v}
                  onClick={() => p.onSettings({ pdf: { ...p.settings.pdf, perSheet: v } })}
                  className={`rounded-md border px-2 py-0.5 ${p.settings.pdf.perSheet === v ? 'border-accent bg-accent/10 font-medium' : 'border-neutral-300 dark:border-neutral-700'}`}
                >
                  {t(label)}
                </button>
              ))}
            </div>
          </div>
          <label className={field}>
            {t('Margins (mm)')}
            <input
              type="number"
              min={0}
              max={40}
              className={`${control} w-20`}
              value={margin}
              onChange={(e) => {
                const v = Math.max(0, Math.min(40, Number(e.target.value) || 0));
                p.onSettings({
                  page: { ...page, marginsMm: { top: v, right: v, bottom: v, left: v } },
                });
              }}
            />
          </label>
          <label className={field}>
            {t('Crop sides')}
            <select
              className={control}
              value={p.settings.crop}
              onChange={(e) => p.onSettings({ crop: e.target.value as 'auto' | 'off' })}
            >
              <option value="auto">{t('Auto')}</option>
              <option value="off">{t('Off')}</option>
            </select>
          </label>
          {p.settings.crop === 'auto' && (
            <p className="pb-1 text-[12px] text-neutral-500">
              {p.cropped ? t('Empty side margins are cropped.') : t('No wide margins to crop.')}
            </p>
          )}
          <label className={field}>
            <span>
              {t('PDF quality')}
              {p.dpi && (
                <span
                  data-testid="effective-dpi"
                  className="ml-1.5 text-[11px] font-normal text-neutral-500"
                  title={
                    p.dpi.effective < p.dpi.raw - 1
                      ? t('Scaled down from {raw} dpi by the quality cap.', {
                          raw: Math.round(p.dpi.raw),
                        })
                      : undefined
                  }
                >
                  {t('{dpi} dpi on paper', { dpi: Math.round(p.dpi.effective) })}
                </span>
              )}
            </span>
            <select
              className={control}
              value={p.settings.exportPreset}
              onChange={(e) => p.onSettings({ exportPreset: e.target.value as ExportPreset })}
            >
              {EXPORT_PRESETS.map((q) => (
                <option key={q} value={q}>
                  {t(QUALITY[q].name)}
                </option>
              ))}
            </select>
          </label>
          <p className="pb-1 text-[12px] text-neutral-500">
            {t(QUALITY[p.settings.exportPreset].summary)}
          </p>
          <PdfOptions settings={p.settings} onSettings={p.onSettings} />
          <label className="block py-1">
            {t('File name')}
            <input
              className={`${control} mt-1 w-full`}
              value={p.settings.filenameTemplate}
              onChange={(e) => p.onSettings({ filenameTemplate: e.target.value })}
              aria-describedby="fname"
            />
          </label>
          <p id="fname" className="break-all text-[12px] text-neutral-500">
            {p.filename}
          </p>
          <p className="pt-1 text-[12px] text-neutral-500">
            {'{title} {domain} {date} {time} {url}'}
          </p>
          <button
            type="button"
            onClick={() => void chrome.runtime.openOptionsPage()}
            className="mt-2 text-accent underline-offset-2 hover:underline"
          >
            {t('All settings, with defaults and recommendations')}
          </button>
        </div>
      )}
    </aside>
  );
}

export interface SeamsCardProps {
  adjustedPx: number;
  unverified: number;
  rawSeams: boolean;
  busy: boolean;
  items: SeamInfo[];
  onToggleRaw: () => void;
  onJumpY: (y: number) => void;
}

interface BreaksProps {
  edits: Edits;
  onReset: () => void;
  /** Breaks worth a look, and which page is shown, to step through them. */
  checks: BreakCheck[];
  page: number;
  onJump: (index: number) => void;
  /** Breaks follow a document's own pages. */
  locked: boolean;
  /** Seam alignment controls when seams were adjusted, unverified, or turned off. */
  seams?: SeamsCardProps;
}

function SeamsCard({ s }: { s?: SeamsCardProps }) {
  if (!s || (!s.adjustedPx && !s.unverified && !s.rawSeams)) return null;
  return (
    <div
      className="mb-3 rounded-md border border-neutral-200 p-2 text-[12px] dark:border-neutral-700"
      data-testid="seams-card"
    >
      <p className="font-medium text-neutral-800 dark:text-neutral-200">{t('Screen seams')}</p>
      {s.rawSeams ? (
        <p className="pt-0.5 text-neutral-500">
          {t('Automatic seam alignment is turned off for this capture.')}
        </p>
      ) : (
        <div className="pt-0.5 text-neutral-600 dark:text-neutral-300">
          {s.adjustedPx > 0 && (
            <p>{t('Screen seams were realigned by {px} px using image matching.', { px: s.adjustedPx })}</p>
          )}
          {s.unverified > 0 && (
            <p>
              {s.unverified === 1
                ? t('1 screen seam could not be verified (content changed while capturing).')
                : t('{n} screen seams could not be verified (content changed while capturing).', {
                    n: s.unverified,
                  })}
            </p>
          )}
        </div>
      )}
      {!s.rawSeams && s.items.length > 0 && (
        <ul className="mt-1 max-h-28 overflow-y-auto">
          {s.items.map((seam) => (
            <li key={`${seam.frame}-${seam.kind}`}>
              <button
                type="button"
                onClick={() => s.onJumpY(seam.y)}
                className="w-full rounded px-1 py-0.5 text-left hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent dark:hover:bg-neutral-800"
              >
                {seam.kind === 'adjusted'
                  ? t('Seam {n}: realigned {px} px', { n: seam.frame, px: Math.abs(seam.delta) })
                  : t('Seam {n}: could not be verified', { n: seam.frame })}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        disabled={s.busy}
        onClick={s.onToggleRaw}
        className={`${button} mt-1.5 w-full`}
      >
        {s.busy
          ? t('Updating seam alignment…')
          : s.rawSeams
            ? t('Realign seams automatically')
            : t('Use original offsets')}
      </button>
    </div>
  );
}

/** Breaks mode: how to edit, and one way back to the automatic result. */
export function BreaksPanel(p: BreaksProps) {
  const edited = p.edits.pinned.length + p.edits.removed.length > 0;
  const tips: Array<[typeof Plus, string]> = [
    [GripHorizontal, 'Drag a line to move a break. Hold Alt to place it freely.'],
    [MousePointerClick, 'Double-click the page to add a break.'],
    [X, 'Point at a break and click × to remove it.'],
  ];
  if (p.locked)
    return (
      <aside className={aside} aria-label={t('Page breaks')}>
        <p className="text-neutral-600 dark:text-neutral-300">
          {t(
            'The breaks follow the document’s own pages, outlined on the strip. Drag a page’s top or bottom edge to set the page height and gap, its sides to set the width; the magnifier shows the exact row.',
          )}
        </p>
        <p className="pt-2 pb-3 text-[12px] text-neutral-500">
          {t(
            'To place breaks yourself instead, choose “Everything I captured” in Pages.',
          )}
        </p>
        <SeamsCard s={p.seams} />
      </aside>
    );
  return (
    <aside className={aside} aria-label={t('Page breaks')}>
      <ul className="space-y-2 pb-3">
        {tips.map(([Icon, text]) => (
          <li key={text} className="flex gap-2 text-neutral-600 dark:text-neutral-300">
            <Icon aria-hidden size={16} className="mt-0.5 shrink-0 text-accent" />
            {t(text)}
          </li>
        ))}
      </ul>
      <ChecksCard checks={p.checks} page={p.page} onJump={p.onJump} />
      <SeamsCard s={p.seams} />
      <button type="button" className={`${button} w-full`} onClick={p.onReset} disabled={!edited}>
        {t('Reset breaks')}
      </button>
      <p className="pt-1 text-[12px] text-neutral-500">
        {edited
          ? t('{added} added or moved, {removed} removed.', {
              added: p.edits.pinned.length,
              removed: p.edits.removed.length,
            })
          : t('All breaks are automatic.')}
      </p>
    </aside>
  );
}

/**
 * The breaks worth a look (forced cuts, unconfirmed, image-only), so a long capture is
 * checked in a few steps instead of break by break.
 */
function ChecksCard(p: Pick<BreaksProps, 'checks' | 'page' | 'onJump'>) {
  if (!p.checks.length)
    return (
      <p className="mb-3 text-[12px] text-neutral-500" data-testid="break-checks">
        {t('Every break falls between lines or blocks. Nothing needs a look.')}
      </p>
    );
  // The check at or after the page shown is "current"; Next and Previous step from there.
  const at = p.checks.findIndex((c) => c.index + 1 === p.page);
  const next = p.checks.find((c) => c.index + 1 > p.page) ?? p.checks[0]!;
  const prev = [...p.checks].reverse().find((c) => c.index + 1 < p.page) ?? p.checks.at(-1)!;
  return (
    <div
      className="mb-3 rounded-md border border-amber-300 bg-amber-50 p-2 dark:border-amber-700 dark:bg-amber-950"
      data-testid="break-checks"
    >
      <p className="font-medium">
        {p.checks.length === 1
          ? t('1 break needs a look')
          : t('{n} breaks need a look', { n: p.checks.length })}
        {at >= 0 ? ` · ${t('{i} of {n}', { i: at + 1, n: p.checks.length })}` : ''}
      </p>
      <ul className="max-h-40 overflow-y-auto py-1 text-[12px]">
        {p.checks.map((c) => (
          <li key={c.index}>
            <button
              type="button"
              className={`w-full rounded px-1 py-0.5 text-left hover:bg-amber-100 dark:hover:bg-amber-900 ${c.index + 1 === p.page ? 'font-medium' : ''}`}
              onClick={() => p.onJump(c.index)}
            >
              {t('After page {n}: {reason}', { n: c.index + 1, reason: tMsg(c.reason) })}
            </button>
          </li>
        ))}
      </ul>
      <div className="flex gap-1">
        <button type="button" className={button} onClick={() => p.onJump(prev.index)}>
          {t('Previous')}
        </button>
        <button type="button" className={button} onClick={() => p.onJump(next.index)}>
          {t('Next')}
        </button>
      </div>
    </div>
  );
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const BANDS: Array<['header' | 'footer', string]> = [
  ['header', 'Header'],
  ['footer', 'Footer'],
];

/** PDF options (UI §3): text layer, links, bookmarks. */
function PdfOptions({ settings, onSettings }: Pick<PagesProps, 'settings' | 'onSettings'>) {
  const pdf = settings.pdf;
  const toggles: Array<['textLayer' | 'links' | 'outline', string]> = [
    ['textLayer', 'Searchable text'],
    ['links', 'Clickable links'],
    ['outline', 'Bookmarks from headings'],
  ];
  return (
    <div className="py-1">
      {toggles.map(([key, label]) => (
        <label key={key} className="flex items-center gap-2 py-0.5">
          <input
            type="checkbox"
            checked={pdf[key]}
            onChange={(e) => onSettings({ pdf: { ...pdf, [key]: e.target.checked } })}
            className="accent-[#0e7c7b]"
          />
          {t(label)}
        </label>
      ))}
    </div>
  );
}

/**
 * PDF → Pages → Page look → Filter: one line per filter (name, what it does); ⓘ opens what it is
 * for and the exact method and numbers. Applies to every page and every output.
 */
function FilterPicker({ value, onChange }: { value: FilterId; onChange: (f: FilterId) => void }) {
  const [open, setOpen] = useState<FilterId | null>(null);
  return (
    <fieldset className="min-w-0">
      <legend className="pb-1 font-semibold">{t('Filter')}</legend>
      <div role="radiogroup" aria-label={t('Filter')} className="flex flex-col">
        {FILTERS.map((f) => (
          <div
            key={f.id}
            className="border-b border-neutral-100 last:border-0 dark:border-neutral-800"
          >
            <div className="flex items-center gap-1">
              <label className="flex min-w-0 flex-1 cursor-pointer items-baseline gap-2 py-1">
                <input
                  type="radio"
                  name="page-filter"
                  checked={value === f.id}
                  onChange={() => onChange(f.id)}
                  className="accent-[#0e7c7b]"
                />
                <span className="shrink-0 font-medium whitespace-nowrap">{t(f.name)}</span>
                <span
                  className="min-w-0 truncate text-[12px] text-neutral-500"
                  title={t(f.short)}
                >
                  {t(f.short)}
                </span>
              </label>
              <button
                type="button"
                aria-expanded={open === f.id}
                aria-label={t('About {name}', { name: t(f.name) })}
                title={t('About {name}', { name: t(f.name) })}
                onClick={() => setOpen(open === f.id ? null : f.id)}
                className="rounded p-0.5 text-neutral-400 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-accent dark:hover:text-white"
              >
                <Info aria-hidden size={14} />
              </button>
            </div>
            {open === f.id && (
              <dl className="mb-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 rounded-md bg-neutral-50 p-2 text-[12px] dark:bg-neutral-800/60">
                <dt className="text-neutral-500">{t('What')}</dt>
                <dd>{tMsg(f.details)}</dd>
                <dt className="text-neutral-500">{t('For')}</dt>
                <dd>{tMsg(f.bestFor)}</dd>
                <dt className="text-neutral-500">{t('Not for')}</dt>
                <dd>{tMsg(f.notFor)}</dd>
                <dt className="text-neutral-500">{t('Method')}</dt>
                <dd className="font-mono text-[11px] leading-snug">{f.params}</dd>
              </dl>
            )}
          </div>
        ))}
      </div>
      <p className="pt-1 text-[12px] text-neutral-500">
        {t('Every page and output. Mark-up stays in colour.')}
      </p>
    </fieldset>
  );
}

/**
 * A row of presets: click one to use it (when `onUse` is given), × removes it, the save
 * buttons add a current value, "Restore defaults" brings back removed built-in ones.
 */
function PresetChips<T>({
  label,
  items,
  name,
  active = () => false,
  onUse,
  onChange,
  saves,
  defaults,
  same,
}: {
  label: string;
  items: T[];
  name: (item: T) => string;
  active?: (item: T) => boolean;
  onUse?: (item: T) => void;
  onChange: (items: T[]) => void;
  /** Save buttons: their label and what they add (null = nothing to save yet). */
  saves: Array<{ label: string; value: T | null }>;
  defaults: T[];
  same: (a: T, b: T) => boolean;
}) {
  const missing = defaults.filter((d) => !items.some((item) => same(item, d)));
  const chip = 'px-1.5 max-w-40 truncate';
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1 pt-1">
      {items.map((item, i) => (
        <span
          key={`${name(item)}-${i}`}
          className={`inline-flex items-center rounded border text-[12px] ${active(item) ? 'border-accent bg-accent/10' : 'border-neutral-300 dark:border-neutral-700'}`}
        >
          {onUse ? (
            <button
              type="button"
              onClick={() => onUse(item)}
              title={tr('Use “{name}”', { name: name(item) })}
              className={`${chip} hover:bg-neutral-100 dark:hover:bg-neutral-800`}
            >
              {name(item)}
            </button>
          ) : (
            <span className={chip} title={name(item)}>
              {name(item)}
            </span>
          )}
          <button
            type="button"
            aria-label={tr('Remove preset {name}', { name: name(item) })}
            title={tr('Remove this preset')}
            onClick={() => onChange(items.filter((_, j) => j !== i))}
            className="border-l border-inherit px-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-white"
          >
            ×
          </button>
        </span>
      ))}
      {saves.map(({ label: l, value }) => {
        const dup = value !== null && items.some((item) => same(item, value));
        const full = items.length >= MAX_PRESETS;
        return (
          <button
            key={l}
            type="button"
            disabled={value === null || dup || full}
            onClick={() => value !== null && onChange([...items, value])}
            title={
              value === null
                ? tr('Nothing to save yet')
                : dup
                  ? tr('Already a preset')
                  : full
                    ? tr('At most {n} presets', { n: MAX_PRESETS })
                    : tr('Keep this as a preset')
            }
            className="rounded border border-dashed border-neutral-400 px-1.5 text-[12px] text-neutral-600 hover:bg-neutral-100 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            {l}
          </button>
        );
      })}
      {missing.length > 0 && (
        <button
          type="button"
          onClick={() => onChange([...items, ...missing])}
          className="text-[12px] text-accent underline-offset-2 hover:underline"
        >
          {tr('Restore defaults')} ({missing.length})
        </button>
      )}
    </div>
  );
}

const WM_COLOURS: Array<[string, string]> = [
  ['#808080', 'Grey'],
  ['#d93025', 'Red'],
  ['#1a73e8', 'Blue'],
];

/**
 * PDF → Pages → Page look: what goes on every page, like a scanning app: labels at the top and bottom
 * (any text, with {date}, {page}…) and a watermark on every page or chosen pages.
 */
export function PageMarkPanel({
  settings,
  onSettings,
  children,
  bare,
}: {
  settings: Settings;
  onSettings: (patch: Partial<Settings>) => void;
  /** Shown first (Personal data). */
  children?: ReactNode;
  /** Inside another panel (the PDF layer's "Page look"): no panel frame of its own. */
  bare?: boolean;
}) {
  const pdf = settings.pdf;
  const wm = pdf.watermark;
  const setWm = (patch: Partial<typeof wm>) =>
    onSettings({ pdf: { ...pdf, watermark: { ...wm, ...patch } } });
  const mode = wm.pages === 'all' || wm.pages === 'first' ? wm.pages : 'some';
  const presets = settings.presets;
  const setPresets = (patch: Partial<Presets>) => onSettings({ presets: { ...presets, ...patch } });
  return (
    <div className={bare ? '' : aside} aria-label={t('Page look')} role="group">
      {children}
      <FilterPicker
        value={pdf.filter}
        onChange={(filter) => onSettings({ pdf: { ...pdf, filter } })}
      />
      <h2 className="mt-3 border-t border-neutral-200 pt-3 font-semibold dark:border-neutral-700">
        {t('Page labels')}
      </h2>
      <p className="pb-1 text-[12px] text-neutral-500">
        {t('On every page, above and below the content.')}
      </p>
      {BANDS.map(([band, label]) => (
        <fieldset key={band} className="pt-1">
          <legend className="flex w-full items-center justify-between pb-1">
            {t(label)}
            <select
              aria-label={t('{band} preset', { band: t(label) })}
              value=""
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'none')
                  onSettings({ pdf: { ...pdf, [band]: { left: '', center: '', right: '' } } });
                const preset = presets.labels[Number(v)];
                if (v !== '' && v !== 'none' && preset)
                  onSettings({ pdf: { ...pdf, [band]: preset.band } });
              }}
              className="rounded border border-neutral-300 bg-white px-1 text-[12px] dark:border-neutral-700 dark:bg-neutral-900"
            >
              <option value="">{t('Presets…')}</option>
              {presets.labels.map((l, i) => (
                <option key={`${l.name}-${i}`} value={i}>
                  {tMsg(l.name)}
                </option>
              ))}
              <option value="none">{t('None')}</option>
            </select>
          </legend>
          <div className="grid grid-cols-3 gap-1">
            {(['left', 'center', 'right'] as const).map((slot) => (
              <input
                key={slot}
                aria-label={`${t(label)} ${t(slot)}`}
                placeholder={t(slot)}
                className={`${control} min-w-0`}
                value={pdf[band][slot]}
                onChange={(e) =>
                  onSettings({ pdf: { ...pdf, [band]: { ...pdf[band], [slot]: e.target.value } } })
                }
              />
            ))}
          </div>
        </fieldset>
      ))}
      <p className="pt-1 text-[12px] text-neutral-500">
        {t('{date} {time} {page} {pages} {title} {domain} {url}, or any text')}
      </p>
      <PresetChips
        label={t('Label presets')}
        items={presets.labels}
        name={(l) => tMsg(l.name)}
        onChange={(labels) => setPresets({ labels })}
        saves={BANDS.map(([band]) => {
          const n = labelName(pdf[band]);
          return {
            label:
              band === 'header' ? t('+ Save header') : t('+ Save footer'),
            value: n ? { name: n, band: pdf[band] } : null,
          };
        })}
        defaults={DEFAULT_PRESETS.labels}
        same={(x, y) => labelName(x.band) === labelName(y.band)}
      />

      <h2 className="mt-4 border-t border-neutral-200 pt-3 font-semibold dark:border-neutral-800">
        {t('Watermark')}
      </h2>
      <input
        aria-label={t('Watermark text')}
        placeholder={t('Text, e.g. CONFIDENTIAL')}
        className={`${control} mt-1 w-full`}
        value={wm.text}
        onChange={(e) => setWm({ text: e.target.value })}
      />
      <PresetChips
        label={t('Watermark presets')}
        items={presets.watermarks}
        name={(w) => w}
        active={(w) => w === wm.text}
        onUse={(w) => setWm({ text: w })}
        onChange={(watermarks) => setPresets({ watermarks })}
        saves={[{ label: t('+ Save'), value: wm.text.trim() || null }]}
        defaults={DEFAULT_PRESETS.watermarks}
        same={(a, b) => a === b}
      />
      <label className={field}>
        {t('Opacity')}
        <input
          type="range"
          min={0.05}
          max={0.6}
          step={0.05}
          value={wm.opacity}
          onChange={(e) => setWm({ opacity: Number(e.target.value) })}
          className="w-28 accent-[#0e7c7b]"
        />
      </label>
      <label className={field}>
        {t('Size')}
        <input
          type="range"
          min={16}
          max={140}
          step={2}
          value={wm.sizePt}
          onChange={(e) => setWm({ sizePt: Number(e.target.value) })}
          className="w-28 accent-[#0e7c7b]"
        />
      </label>
      <div className={field}>
        <span id="wm-angle">{t('Angle')}</span>
        <div role="radiogroup" aria-labelledby="wm-angle" className="flex gap-1">
          {[45, 0, -45].map((a) => (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={wm.angle === a}
              onClick={() => setWm({ angle: a })}
              className={`${button} ${wm.angle === a ? 'border-accent bg-accent/10 text-accent' : ''}`}
            >
              {a}°
            </button>
          ))}
        </div>
      </div>
      <div className={field}>
        <span id="wm-colour">{t('Colour')}</span>
        <div role="radiogroup" aria-labelledby="wm-colour" className="flex gap-1">
          {WM_COLOURS.map(([c, name]) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={wm.color === c}
              aria-label={t(name)}
              onClick={() => setWm({ color: c })}
              className={`h-5 w-5 rounded-full border border-neutral-300 ${wm.color === c ? 'ring-2 ring-accent ring-offset-1' : ''}`}
              style={{ background: c }}
            />
          ))}
        </div>
      </div>
      <fieldset className="pt-1">
        <legend className="pb-1">{t('Apply to')}</legend>
        {(
          [
            ['all', 'Every page'],
            ['first', 'First page only'],
            ['some', 'These pages:'],
          ] as const
        ).map(([v, label]) => (
          <label key={v} className="flex items-center gap-2 py-0.5">
            <input
              type="radio"
              name="wm-pages"
              checked={mode === v}
              onChange={() => setWm({ pages: v === 'some' ? '1' : v })}
              className="accent-[#0e7c7b]"
            />
            {t(label)}
            {v === 'some' && mode === 'some' && (
              <input
                aria-label={t('Watermark pages')}
                className={`${control} w-24`}
                value={wm.pages}
                placeholder={t('1-3, 5')}
                onChange={(e) => setWm({ pages: e.target.value })}
              />
            )}
          </label>
        ))}
      </fieldset>
      {wm.text.trim() && (
        <button
          type="button"
          onClick={() => setWm({ text: '' })}
          className="mt-2 text-[12px] text-accent underline-offset-2 hover:underline"
        >
          {t('Remove watermark')}
        </button>
      )}
      <p className="pt-2 text-[12px] text-neutral-500">
        {t('Shown in Pages and in the saved PDF.')}
      </p>
    </div>
  );
}

// Per-viewer UI memory only; storage may be unavailable, and that's fine.
function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
export function writeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* not essential */
  }
}
