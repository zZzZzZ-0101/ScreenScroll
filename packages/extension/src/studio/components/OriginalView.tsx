import { Copy, FileText, ImageDown, Printer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { t } from '@/shared/i18n';
import { composePage } from '@/studio/engine/compose';
import type { FrameCache, LoadedSession } from '@/studio/engine/session';
import { stepZoom, type Zoom } from './ZoomControl';

const TILE = 1024;
const PAD = 24;

/**
 * The capture exactly as it was taken (user, 2026-12-03: "原版的就必须是 original"): one long
 * picture, like any screenshot tool shows it. No pages, no cropped sides, no filter, no
 * marks: those live in Pages, Breaks and Mark up, and never change what is shown here.
 */
export function OriginalView(p: {
  session: LoadedSession;
  frames: FrameCache;
  zoom: Zoom;
  onZoom: (z: Zoom) => void;
  onEffective: (z: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(800);
  useEffect(() => {
    const el = scroller.current!;
    const ro = new ResizeObserver(() => setAvail(el.clientWidth - 2 * PAD));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const W = p.session.width;
  const H = p.session.height;
  // Fit the width, never enlarging a narrow capture; or the zoom chosen.
  const z =
    typeof p.zoom === 'number' ? p.zoom : Math.max(0.1, Math.min(1, avail / Math.max(1, W)));
  const { onEffective } = p;
  useEffect(() => onEffective(z), [z, onEffective]);
  const latest = useRef({ z, onZoom: p.onZoom });
  latest.current = { z, onZoom: p.onZoom };
  useEffect(() => {
    const el = scroller.current!;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      latest.current.onZoom(stepZoom(latest.current.z, e.deltaY < 0 ? 1 : -1));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const tiles: Array<{ y0: number; y1: number }> = [];
  for (let y0 = 0; y0 < H; y0 += TILE) tiles.push({ y0, y1: Math.min(H, y0 + TILE) });
  return (
    <div
      ref={scroller}
      className="flex-1 overflow-auto bg-neutral-100 dark:bg-neutral-950"
      style={{ padding: PAD }}
      data-testid="original-view"
      aria-label={t('The capture as taken')}
    >
      <div
        className="relative mx-auto bg-white shadow-sm"
        style={{ width: W * z, height: H * z }}
      >
        {tiles.map((tile) => (
          <RawTile key={tile.y0} session={p.session} frames={p.frames} {...tile} z={z} />
        ))}
      </div>
    </div>
  );
}

/** One band of the capture, drawn only when near the screen (memory stays bounded). */
function RawTile(p: {
  session: LoadedSession;
  frames: FrameCache;
  y0: number;
  y1: number;
  z: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const W = p.session.width;
  useEffect(() => {
    const io = new IntersectionObserver((e) => setVisible(e.some((x) => x.isIntersecting)), {
      rootMargin: '600px',
    });
    io.observe(ref.current!);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const scale = Math.min(1, (p.z * (devicePixelRatio || 1)) / p.session.dpr);
    void composePage(p.session, p.frames, { x0: 0, x1: W, y0: p.y0, y1: p.y1 }, scale).then(
      (img) => {
        const c = ref.current;
        if (cancelled || !c) return;
        c.width = img.width;
        c.height = img.height;
        c.getContext('2d')!.drawImage(img, 0, 0);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [visible, p.session, p.frames, p.y0, p.y1, p.z, W]);
  return (
    <canvas
      ref={ref}
      className="absolute left-0"
      style={{ top: p.y0 * p.z, width: W * p.z, height: (p.y1 - p.y0) * p.z }}
    />
  );
}

/**
 * The side panel next to the original, like FireShot's capture page: the outputs first
 * (Save as PDF opens its options; the image, copy and print are one click), then the ways
 * to change things, each one step away.
 */
export function OriginalPanel(p: {
  width: number;
  height: number;
  dpr: number;
  busy: boolean;
  /** What the PDF and Print add (marks, filter…), so the image buttons' "as taken" is plain. */
  applied: string[];
  onSavePdf: () => void;
  onSaveImage: () => void;
  onCopy: () => void;
  onPrint: () => void;
  onPages: () => void;
  onMarkup: () => void;
}) {
  const px = (v: number) => Math.round(v * p.dpr).toLocaleString('en-US');
  const action =
    'flex w-full items-center gap-2.5 rounded-md border border-neutral-300 px-3 py-2 text-left hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800';
  const edit =
    'w-full rounded-md px-3 py-1.5 text-left hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent dark:hover:bg-neutral-800';
  return (
    <aside className="p-3 text-[13px]" aria-label={t('Original')} data-testid="original-panel">
      <h2 className="font-semibold">{t('Your capture, exactly as taken')}</h2>
      <p className="pb-3 text-[12px] text-neutral-500">
        {t('{w} × {h} px · nothing cropped, split or changed', { w: px(p.width), h: px(p.height) })}
      </p>
      <h3 className="pb-1 text-[12px] font-medium text-neutral-500 uppercase">{t('Save')}</h3>
      <div className="space-y-1.5">
        <button
          type="button"
          disabled={p.busy}
          onClick={p.onSavePdf}
          className={action}
        >
          <FileText aria-hidden size={16} className="text-accent" />
          <span className="flex-1">{t('Save as PDF…')}</span>
          <kbd className="text-[11px] font-normal text-neutral-500">Ctrl+S</kbd>
        </button>
        <button type="button" disabled={p.busy} onClick={p.onSaveImage} className={action}>
          <ImageDown aria-hidden size={16} className="text-accent" />
          {t('Save as image (PNG)')}
        </button>
        <button type="button" disabled={p.busy} onClick={p.onCopy} className={action}>
          <Copy aria-hidden size={16} className="text-accent" />
          {t('Copy to clipboard')}
        </button>
        <button type="button" disabled={p.busy} onClick={p.onPrint} className={action}>
          <Printer aria-hidden size={16} className="text-accent" />
          {t('Print')}
        </button>
      </div>
      {p.applied.length > 0 && (
        <p className="pt-2 text-[12px] text-neutral-500" data-testid="original-applied">
          {t('PDF and Print include: {list}. The image and Copy are as taken.', {
            list: p.applied.join(' · '),
          })}
        </p>
      )}
      <h3 className="pt-4 pb-1 text-[12px] font-medium text-neutral-500 uppercase">{t('Edit')}</h3>
      <div>
        <button type="button" onClick={p.onMarkup} className={edit}>
          <span className="block">{t('Mark up →')}</span>
          <span className="block text-[12px] text-neutral-500">
            {t('Arrows, boxes, text, blur private details, crop')}
          </span>
        </button>
        <button type="button" onClick={p.onPages} className={edit}>
          <span className="block">{t('Adjust the PDF’s pages →')}</span>
          <span className="block text-[12px] text-neutral-500">
            {t('Paper, page breaks, suggestions, header and footer, watermark')}
          </span>
        </button>
      </div>
      <p className="pt-4 text-[12px] text-neutral-500">
        {t('This view always shows the capture as taken; changes made elsewhere never alter it.')}
      </p>
    </aside>
  );
}
