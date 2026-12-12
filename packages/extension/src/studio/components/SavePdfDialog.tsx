import { PAPERS, type PaperId } from '@screenscroll/core';
import {
  AlertTriangle,
  FileText,
  RectangleHorizontal,
  RectangleVertical,
  ScrollText,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { t } from '@/shared/i18n';
import type { Settings } from '@/shared/settings';

export type PdfLayout = 'pages' | 'long';

/** Something to look at before saving, and where to fix it. */
export interface SaveIssue {
  text: string;
  action?: { label: string; run: () => void };
}

const LAYOUT_KEY = 'ss-pdf-layout';
function readLayout(): PdfLayout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'long' ? 'long' : 'pages';
  } catch {
    return 'pages';
  }
}
function writeLayout(l: PdfLayout) {
  try {
    localStorage.setItem(LAYOUT_KEY, l);
  } catch {
    // Without storage the dialog starts on Pages next time.
  }
}

/**
 * Save as PDF, in one place (user, 2026-12-12: "首先考虑pdf保存，借鉴fireshot等软件的ui"):
 * like FireShot's PDF dialog, the few choices a PDF needs (pages or one long page, paper,
 * orientation, what to keep), a summary of what will be saved, and Save. Changes are the
 * same settings as in PDF → Pages, so they are remembered and one click from being undone
 * there; nothing here alters the capture itself.
 */
export function SavePdfDialog(p: {
  settings: Settings;
  onSettings: (patch: Partial<Settings>) => void;
  pages: number;
  estimate: number | null;
  /** Width × height of the capture, device px, for the one-long-page summary. */
  size: { w: number; h: number };
  /** What to look at first (rule 7: never fail silently, least of all where people save). */
  issues: SaveIssue[];
  /** What the PDF carries beyond the capture: marks, filter, watermark, crop. */
  applied: string[];
  /** The file name the PDF will get, from the template in settings. */
  filename: string;
  busy: boolean;
  onSave: (layout: PdfLayout) => void;
  onAdjust: () => void;
  onClose: () => void;
}) {
  const [layout, setLayoutState] = useState<PdfLayout>(readLayout);
  const setLayout = (l: PdfLayout) => {
    setLayoutState(l);
    writeLayout(l);
  };
  const save = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);
  // Focus Save; while a save is still running Save is disabled, so the dialog itself takes
  // focus, and Esc closes it wherever focus is.
  useEffect(() => {
    if (save.current && !save.current.disabled) save.current.focus();
    else dialog.current?.focus();
  }, []);
  const { onClose } = p;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [onClose]);
  const page = p.settings.page;
  const pdf = p.settings.pdf;
  const paperId = typeof page.paper === 'string' ? page.paper : 'custom';
  const choice = (on: boolean) =>
    `flex w-full items-start gap-3 rounded-lg border p-3 text-left focus-visible:outline-2 focus-visible:outline-accent ${on ? 'border-accent bg-accent/5 ring-1 ring-accent' : 'border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800'}`;
  const toggle = (key: 'textLayer' | 'links' | 'outline', label: string) => (
    <label className="flex items-center gap-2 py-0.5">
      <input
        type="checkbox"
        checked={pdf[key]}
        onChange={(e) => p.onSettings({ pdf: { ...pdf, [key]: e.target.checked } })}
        className="accent-[#0e7c7b]"
      />
      {t(label)}
    </label>
  );
  const mb = (b: number) =>
    b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`;
  const summary =
    layout === 'long'
      ? t('1 page · {w} × {h} px, no breaks', {
          w: p.size.w.toLocaleString('en-US'),
          h: p.size.h.toLocaleString('en-US'),
        })
      : [
          t(p.pages === 1 ? '{n} page' : '{n} pages', { n: p.pages }),
          `${paperId === 'custom' ? t('Custom') : paperId} ${t(page.orientation === 'landscape' ? 'landscape' : 'portrait')}`,
          p.estimate === null
            ? t('estimating size')
            : t('about {size}', { size: mb(p.estimate) }),
        ].join(' · ');

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4"
      onClick={p.onClose}
    >
      <section
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t('Save as PDF')}
        data-testid="save-pdf-dialog"
        className="w-[30rem] max-w-full rounded-xl border outline-none border-neutral-200 bg-white p-4 text-[13px] shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'SELECT') {
            e.preventDefault();
            p.onSave(layout);
          }
        }}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">{t('Save as PDF')}</h2>
          <button
            type="button"
            aria-label={t('Close')}
            onClick={p.onClose}
            className="rounded p-1 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <X aria-hidden size={16} />
          </button>
        </div>

        <div role="radiogroup" aria-label={t('Layout')} className="space-y-2">
          <button
            type="button"
            role="radio"
            aria-checked={layout === 'pages'}
            onClick={() => setLayout('pages')}
            className={choice(layout === 'pages')}
          >
            <FileText aria-hidden size={22} className="mt-0.5 shrink-0 text-accent" />
            <span>
              <span className="block font-medium">{t('Pages, like a document')}</span>
              <span className="block text-[12px] text-neutral-500">
                {t('For reading and printing. Breaks fall between lines, never through text.')}
              </span>
            </span>
          </button>
          {layout === 'pages' && (
            <div className="ml-9 flex flex-wrap items-center gap-2 pb-1">
              <select
                aria-label={t('Paper')}
                value={paperId}
                onChange={(e) =>
                  p.onSettings({ page: { ...page, paper: e.target.value as PaperId } })
                }
                className="rounded-md border border-neutral-300 bg-white px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"
              >
                {Object.keys(PAPERS).map((id) => (
                  <option key={id}>{id}</option>
                ))}
                {paperId === 'custom' && <option value="custom">{t('Custom')}</option>}
              </select>
              <div role="radiogroup" aria-label={t('Orientation')} className="flex gap-1">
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
                    onClick={() => p.onSettings({ page: { ...page, orientation: o } })}
                    className={`flex items-center gap-1 rounded-md border px-2 py-1 ${page.orientation === o ? 'border-accent bg-accent/10 text-accent' : 'border-neutral-300 dark:border-neutral-700'}`}
                  >
                    <Icon aria-hidden size={14} />
                    {t(label)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <button
            type="button"
            role="radio"
            aria-checked={layout === 'long'}
            onClick={() => setLayout('long')}
            className={choice(layout === 'long')}
          >
            <ScrollText aria-hidden size={22} className="mt-0.5 shrink-0 text-accent" />
            <span>
              <span className="block font-medium">{t('One long page')}</span>
              <span className="block text-[12px] text-neutral-500">
                {t('The whole capture on one tall page, like the screenshot. No breaks.')}
              </span>
            </span>
          </button>
        </div>

        {p.issues.length > 0 && (
          <div
            className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-[12px] dark:border-amber-700 dark:bg-amber-950"
            data-testid="save-pdf-issues"
          >
            <p className="flex items-center gap-1 pb-1 font-medium">
              <AlertTriangle aria-hidden size={14} className="text-amber-600" />
              {t(p.issues.length === 1 ? 'Before you save: {n} thing to check' : 'Before you save: {n} things to check', { n: p.issues.length })}
            </p>
            <ul className="space-y-1">
              {p.issues.map((issue, i) => (
                <li key={i} className="flex items-baseline justify-between gap-2">
                  <span>{issue.text}</span>
                  {issue.action && (
                    <button
                      type="button"
                      onClick={issue.action.run}
                      className="shrink-0 text-accent underline-offset-2 hover:underline"
                    >
                      {issue.action.label}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <fieldset className="mt-3 border-t border-neutral-200 pt-2 dark:border-neutral-800">
          <legend className="sr-only">{t('Keep in the PDF')}</legend>
          <div className="flex flex-wrap gap-x-4">
            {toggle('textLayer', 'Searchable text')}
            {toggle('links', 'Clickable links')}
            {toggle('outline', 'Bookmarks from headings')}
          </div>
        </fieldset>

        <p className="mt-3 rounded-md bg-neutral-50 px-3 py-2 dark:bg-neutral-800" data-testid="save-pdf-summary">
          {summary}
          {p.applied.length > 0 && (
            <span className="block text-[12px] text-neutral-500" data-testid="save-pdf-applied">
              {t('Includes: {list}', { list: p.applied.join(' · ') })}
            </span>
          )}
          <span className="block truncate text-[12px] text-neutral-500" title={p.filename}>
            {t('File name: {name}', { name: p.filename })}
          </span>
        </p>

        <div className="mt-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={p.onAdjust}
            className="text-[12px] text-accent underline-offset-2 hover:underline"
          >
            {t('Preview and adjust pages…')}
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={p.onClose}
              className="rounded-md border border-neutral-300 px-3 py-1.5 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
            >
              {t('Cancel')}
            </button>
            <button
              ref={save}
              type="button"
              disabled={p.busy}
              onClick={() => p.onSave(layout)}
              className="rounded-md bg-accent px-4 py-1.5 font-medium text-white hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            >
              {t('Save')}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
