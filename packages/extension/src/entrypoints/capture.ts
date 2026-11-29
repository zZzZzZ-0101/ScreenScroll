import {
  DEFAULT_LIMITS,
  LAZY_SRCSET_ATTRS,
  LAZY_SRC_ATTRS,
  MutationLog,
  STUCK_WARNING,
  chooseScrollTarget,
  estimateScreens,
  isPlaceholderSrc,
  isStuck,
  nextStep,
  regionFrame,
  type Annotation,
  type NextStep,
  type PillReserve,
  type Rect,
  type Region,
  type ScrollCandidate,
} from '@screenscroll/core';
import { collectHints, type CollectContext } from '@/content/hints-collector';
import {
  OVERLAY_WARNING,
  TAB_HIDDEN,
  type CaptureControl,
  type CaptureDone,
  type CapturePause,
  type CaptureResume,
  type GrabFrame,
  type GrabResult,
  type PageNotice,
  type QuietFallback,
  type StartCapture,
} from '@/shared/messages';
import { pickArea, type AreaOutput } from '@/content/area-picker';
import { elementRegion, pickElement, pickLines, pickScrollArea } from '@/content/page-ui';
import { makePill, type Pill } from '@/content/pill';
import { extractArticle, mountReaderView } from '@/content/reader';
import {
  countHorizontalClippers,
  documentTarget,
  elementTarget,
  isScroller,
  type Target,
} from '@/content/targets';
import { setLang, t as tr } from '@/shared/i18n';

// Injected on demand into the page (CAPTURE §2). All page changes go through `log` so they
// are undone on success, error, Esc and pagehide (CAPTURE §10).
export default defineUnlistedScript(() => {
  const w = window as unknown as { __spCaptureLoaded?: boolean };
  if (w.__spCaptureLoaded) return;
  w.__spCaptureLoaded = true;

  chrome.runtime.onMessage.addListener(
    (
      msg:
        | StartCapture
        | CaptureControl
        | CapturePause
        | CaptureResume
        | PageNotice
        | { type: 'sp:status' },
      _sender,
      reply,
    ) => {
      // Is a capture really running here? (A record can say so after a reload or crash.)
      if (msg.type === 'sp:status') {
        reply({ sessionId: control?.sessionId ?? null, paused: control?.isPaused() ?? false });
        return false;
      }
      if (msg.type === 'sp:start') {
        // The page-side hints speak the user's language (it can't read settings itself).
        if (msg.lang) setLang(msg.lang);
        void run(msg);
      }
      // From the toolbar panel: the same Stop here / Cancel / Pause / Resume as on the pill.
      if (msg.type === 'sp:control') control?.[msg.action]();
      if (msg.type === 'sp:pause' && control && (!msg.sessionId || control.sessionId === msg.sessionId))
        control.pause();
      if (msg.type === 'sp:resume' && control && (!msg.sessionId || control.sessionId === msg.sessionId))
        control.resume();
      // After a quick output (copy, PDF) finished elsewhere: say so where the user is.
      if (msg.type === 'sp:notice') makePill().notice(msg.text, 'done', 3000);
      return false;
    },
  );
});

const FREEZE_CSS = `*, *::before, *::after {
  animation-duration: 1ms !important; animation-iteration-count: 1 !important;
  transition-duration: 1ms !important; caret-color: transparent !important;
  scroll-behavior: auto !important;
}`;

/** What to capture once the user has picked (or nothing needed picking). */
type Plan =
  | { kind: 'scroll'; target: Target | null; visibleOnly: boolean } // null = choose automatically
  | {
      kind: 'region';
      target: Target;
      region: Region;
      /** Area mode: how the user chose to finish, and the marks drawn before capturing. */
      output?: AreaOutput;
      annotations?: Annotation[];
    };

/** The picker step of selection, element and scroll-area modes (UI §2). Null = cancelled. */
async function plan(msg: StartCapture): Promise<Plan | null> {
  switch (msg.mode) {
    case 'full':
    case 'visible':
      if (msg.region) return { kind: 'region', target: documentTarget(), region: msg.region };
      return { kind: 'scroll', target: null, visibleOnly: msg.mode === 'visible' };
    case 'reader':
      return { kind: 'scroll', target: documentTarget(), visibleOnly: false };
    case 'selection': {
      const sel = msg.region ? { target: documentTarget(), region: msg.region } : await pickArea();
      return sel && { kind: 'region', ...sel };
    }
    case 'lines': {
      const sel = msg.region ? { target: documentTarget(), region: msg.region } : await pickLines();
      return sel && { kind: 'region', ...sel };
    }
    case 'element': {
      if (msg.region) return { kind: 'region', target: documentTarget(), region: msg.region };
      const el = await pickElement();
      if (!el) return null;
      // An element that scrolls is captured whole, like a page (CAPTURE §14).
      if (isScroller(el)) return { kind: 'scroll', target: elementTarget(el), visibleOnly: false };
      return { kind: 'region', ...elementRegion(el) };
    }
    case 'pick-scroller': {
      const el = await pickScrollArea();
      return el && { kind: 'scroll', target: elementTarget(el), visibleOnly: false };
    }
  }
}

/** The running capture's Pause/Resume/Stop/Cancel, for messages from the toolbar panel. */
let control: {
  stop: () => void;
  cancel: () => void;
  pause: () => void;
  resume: () => void;
  isPaused: () => boolean;
  sessionId: string;
} | null = null;

async function run(msg: StartCapture): Promise<void> {
  const log = new MutationLog();
  const warnings: string[] = [];
  let cancelled = false;
  let stopped = false;
  let paused = false;
  let picking = false;
  let resumeWaiters: Array<() => void> = [];
  let status: CaptureDone['status'];
  let finishWith: Pick<CaptureDone, 'output' | 'annotations' | 'region' | 'title'> = {};
  let size = { width: 0, height: 0 };
  /** Why the capture had to end and its frames were thrown away (shown on the page). */
  let abandoned: string | null = null;
  const pillRef: { current: Pill | null } = { current: null };
  const ensurePill = () => {
    if (!pillRef.current) {
      pillRef.current = makePill({ onPause: pause, onResume: resume, onStop: stop, onCancel: cancel });
    }
    return pillRef.current;
  };
  const wake = () => {
    const list = resumeWaiters;
    resumeWaiters = [];
    for (const fn of list) fn();
  };
  const cancel = () => {
    cancelled = true;
    paused = false;
    pillRef.current?.setPaused(false);
    wake();
    // A picker is waiting for the user: Esc is how it ends.
    if (picking) dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  };
  const stop = () => {
    stopped = true;
    paused = false;
    pillRef.current?.setPaused(false);
    wake();
    pillRef.current?.set(tr('Stopping…'));
  };
  const pause = () => {
    if (paused || cancelled || stopped) return;
    paused = true;
    pillRef.current?.setPaused(true);
    pillRef.current?.set(tr('Paused'));
  };
  const resume = () => {
    if (!paused) return;
    paused = false;
    pillRef.current?.setPaused(false);
    pillRef.current?.set(tr('Resuming…'));
    wake();
  };
  const waitIfPaused = async () => {
    while (paused && !cancelled && !stopped) {
      await new Promise<void>((r) => resumeWaiters.push(r));
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  };
  const onHide = () => {
    cancelled = true;
    wake();
    log.restore();
  };
  control = { stop, cancel, pause, resume, isPaused: () => paused, sessionId: msg.sessionId };
  let unguard = () => {};
  // Esc must reach this page even if the user last clicked into an embedded frame.
  const focused = document.activeElement;
  if (focused instanceof HTMLIFrameElement) {
    focused.blur();
    log.record(() => focused.focus());
  }

  try {
    addEventListener('keydown', onKey, true);
    if (msg.delayMs) {
      const p = ensurePill();
      // UI §1 delayed capture: time to open a menu or hover a tooltip.
      for (let left = Math.ceil(msg.delayMs / 1000); left > 0 && !cancelled; left--) {
        p.set(tr('Capturing in {n} s', { n: left }));
        await sleep(1000);
      }
      if (cancelled) throw new Cancelled();
      // The pickers show their own hint (with Esc) while the user chooses.
      p.hide();
    }
    removeEventListener('keydown', onKey, true);
    if (msg.timing) timing = msg.timing;
    picking = true;
    let p = await plan(msg);
    picking = false;
    if (!p || cancelled) throw new Cancelled();
    if (p.kind === 'region') {
      finishWith = {
        ...finishWith,
        output: p.output,
        annotations: p.annotations,
        ...(!p.target.el ? { region: p.region } : {}),
      };
    }
    // A zero-size selection or a hidden element: say so rather than produce nothing.
    if (p.kind === 'region' && (p.region.x1 - p.region.x0 < 1 || p.region.y1 - p.region.y0 < 1))
      throw new Error('The selected area is empty, so nothing was captured.');
    const isVisibleOnly = p.kind === 'scroll' && p.visibleOnly;
    const activePill = ensurePill();
    if (isVisibleOnly) {
      // Single-screen visible capture finishes in one frame: keep the pill hidden so it never flashes.
      activePill.hide();
    } else {
      activePill.set(tr('Getting the page ready'));
      activePill.show();
    }
    addEventListener('keydown', onKey, true);
    addEventListener('pagehide', onHide);
    unguard = guardInput(activePill);

    // Clean (reader) capture: extract article from a DOM clone and mount a reversible ~720 px view.
    let readerRoot: HTMLElement | null = null;
    if (msg.mode === 'reader') {
      const se = document.scrollingElement ?? document.documentElement;
      const savedY = se.scrollTop;
      log.record(() => {
        if (Math.abs(se.scrollTop - savedY) > 0.5) se.scrollTop = savedY;
      });
      const article = extractArticle(document);
      if (!article) {
        throw new Error(
          tr(
            'This page does not look like an article, so Clean page could not extract it. Try Capture full page instead.',
          ),
        );
      }
      if (article.title) finishWith = { ...finishWith, title: article.title };
      readerRoot = mountReaderView(log, article, location.href);
    }

    let target = readerRoot ? documentTarget() : (p.target ?? pickTarget());
    // A dialog-style scroll lock (overflow hidden on html/body) leaves nothing to scroll.
    // Only unlock when no inner scroller was found, so app layouts keep their panel.
    if (
      !readerRoot &&
      p.kind === 'scroll' &&
      !p.target &&
      !target.el &&
      target.scrollHeight <= innerHeight + 2 &&
      unlockScroll(log)
    ) {
      target = pickTarget();
    }
    const startOffset = readerRoot ? 0 : target.offset;
    const t = target;
    if (!readerRoot)
      log.record(() => {
        if (Math.abs(t.offset - startOffset) > 0.5) t.scrollTo(startOffset);
      });
    const startHere =
      !readerRoot && msg.startAt === 'here' && p.kind === 'scroll' && !p.visibleOnly && startOffset > 0;
    warnings.push(...prepare(log, target, !!msg.hideOverlays, isVisibleOnly));
    // Viewers that live in an embedded frame (some document previews) can't be scrolled from
    // here: say so instead of quietly returning one screen.
    if (!readerRoot && p.kind === 'scroll' && !target.el && target.maxScroll <= 2) {
      const front = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      if (front instanceof HTMLIFrameElement) {
        const r = front.getBoundingClientRect();
        if (r.width * r.height > 0.3 * innerWidth * innerHeight)
          warnings.push(
            'The content is inside an embedded frame that ScreenScroll can’t scroll yet, so only the visible screen was captured. Try opening the frame’s content in its own tab.',
          );
      }
    }
    const iframes = readerRoot ? 0 : unreadableIframes();
    if (iframes > 0) {
      warnings.push(
        `${iframes} embedded frame(s) from other sites were captured as pictures only; their text and links are not readable.`,
      );
    }
    const clippers = countHorizontalClippers(
      readerRoot ?? target.el ?? document.body,
      p.kind === 'region' ? p.region : undefined,
      target.crop,
      target.offset,
    );
    if (clippers === 1) {
      warnings.push(tr('1 wide area scrolls sideways and is clipped in this capture.'));
    } else if (clippers > 1) {
      warnings.push(
        tr('{n} wide areas scroll sideways and are clipped in this capture.', { n: clippers }),
      );
    }
    const promotedLazy = eagerLoadImages(log);
    // In the background: only the page itself (the debugger pictures its layout, not the
    // inside of a scroll area), and without the look-ahead pass, which scrolls.
    // A scroll area inside the page is drawn in full for the capture (logged, put back
    // after), so the debugger can picture it from the layout too.
    const quiet = !!msg.quiet && !readerRoot && p.kind === 'scroll' && !p.visibleOnly;
    if (quiet && target.el && !expandForQuiet(log, target)) {
      warnings.push(
        'This part scrolls inside the page and could not be drawn in full, so it was captured by scrolling.',
      );
    }
    const quietNow = quiet && (!target.el || expanded.has(target.el));
    if (msg.quiet && !quietNow) {
      const fallback = (await chrome.runtime
        .sendMessage({
          type: 'sp:quiet-fallback',
          sessionId: msg.sessionId,
        } satisfies QuietFallback)
        .catch(() => ({}))) as { warning?: string } | undefined;
      if (fallback?.warning) warnings.push(fallback.warning);
    }
    // Settings → "Where I am now": capture from current scroll offset to the end.
    // Quiet mode supports a starting offset directly via CDP clip; on-screen capture uses region mode.
    if (!quietNow && startHere) {
      p = {
        kind: 'region',
        target,
        region: {
          x0: target.crop.x,
          x1: target.crop.x + target.crop.width,
          y0: startOffset,
          y1: target.scrollHeight,
        },
      };
    }
    activePill.canPause(!isVisibleOnly);
    const hasLazyContent =
      promotedLazy ||
      [...document.images].some(
        (img) =>
          !img.complete || img.naturalWidth === 0 || isPlaceholderSrc(img.getAttribute('src')),
      ) ||
      !!document.querySelector('[data-src], [data-lazy-src], [data-original], [data-bg]');
    if (!quietNow && hasLazyContent && (p.kind === 'region' || !p.visibleOnly)) {
      const from = p.kind === 'region' ? p.region.y0 : 0;
      const to = p.kind === 'region' ? p.region.y1 : Infinity;
      const preload = await preloadPass(
        target,
        () => cancelled,
        waitIfPaused,
        Math.min(200, msg.limits?.maxScreens ?? DEFAULT_LIMITS.maxScreens),
        from,
        to,
      );
      if (preload) warnings.push(preload);
      if (Math.abs(target.offset - from) > 0.5) target.scrollTo(from);
    }
    // One global wait so slow images requested by the preload pass can finish (CAPTURE §5).
    await waitForImages([...document.images], timing.pageImageWaitMs);
    await document.fonts.ready;

    const ctx: LoopContext = {
      msg,
      log,
      warnings,
      pill: activePill,
      cancelled: () => cancelled,
      stopped: () => stopped,
      waitIfPaused,
      size: { width: innerWidth, height: innerHeight },
      hints: {
        root: readerRoot ?? target.el ?? document.body,
        crop: target.crop,
        offset: 0,
        seen: new Set<string>(),
        skipTextRuns: false,
        order: new WeakMap<Node, number>(),
        nextOrder: 0,
      },
    };
    const result =
      p.kind === 'region'
        ? await captureRegion(ctx, target, p.region)
        : quietNow
          ? await captureQuiet(ctx, target, startHere ? startOffset : 0)
          : await captureScroll(ctx, target, p.visibleOnly);
    status = result.status;
    size = result.size;
  } catch (e) {
    if (e instanceof Abandoned) {
      status = 'cancelled';
      abandoned = e.message;
      warnings.push(e.message);
    } else if (e instanceof Cancelled) status = 'cancelled';
    else {
      status = 'error';
      warnings.push(`Capture failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  } finally {
    unguard();
    control = null;
    wake();
    // Whatever happened is said where the user is looking (never fail silently), and stays
    // long enough to read.
    if (status! === 'error') ensurePill().notice(warnings.at(-1)!.replace(/^Capture failed: /, ''));
    else if (abandoned) ensurePill().notice(abandoned);
    else if (status! === 'cancelled')
      ensurePill().notice('Capture cancelled. Nothing was saved.', 'done', 3500);
    else pillRef.current?.remove();
    const errors = log.restore();
    if (errors.length) warnings.push(`${errors.length} page change(s) could not be undone.`);
    removeEventListener('keydown', onKey, true);
    removeEventListener('pagehide', onHide);
  }

  const done: CaptureDone = {
    type: 'sp:done',
    sessionId: msg.sessionId,
    status,
    docWidth: size.width,
    docHeight: size.height,
    warnings,
    ...finishWith,
  };
  await chrome.runtime.sendMessage(done);
}

class Cancelled extends Error {}
/** The capture can't go on (the window was resized): it ends and nothing is kept. */
class Abandoned extends Error {}

/**
 * While capturing, scrolling, clicking or typing in the page would spoil the frames. Block
 * them, and answer each attempt by saying on the pill that the page is paused and how to
 * stop (an accidental start must never leave the user stuck). The pill's own buttons work.
 */
function guardInput(pill: Pill): () => void {
  const SCROLL_KEYS = new Set([
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'PageUp',
    'PageDown',
    'Home',
    'End',
    ' ',
  ]);
  const block = (e: Event) => {
    if (e.target === pill.host) return;
    e.preventDefault();
    e.stopPropagation();
    pill.alert();
  };
  const onKey = (e: KeyboardEvent) => {
    if (SCROLL_KEYS.has(e.key) && e.target !== pill.host) block(e);
  };
  const types = [
    'wheel',
    'touchmove',
    'mousedown',
    'pointerdown',
    'click',
    'auxclick',
    'contextmenu',
  ];
  for (const t of types) addEventListener(t, block, { capture: true, passive: false });
  addEventListener('keydown', onKey, true);
  return () => {
    for (const t of types) removeEventListener(t, block, { capture: true });
    removeEventListener('keydown', onKey, true);
  };
}

interface LoopContext {
  msg: StartCapture;
  log: MutationLog;
  warnings: string[];
  pill: Pill;
  cancelled: () => boolean;
  /** "Stop here": end now and keep what was captured. */
  stopped: () => boolean;
  /** Suspends cleanly between frames while paused; wakes immediately on resume, stop, or cancel. */
  waitIfPaused: () => Promise<void>;
  /** Window size at the start; frames from a different size can't be stitched. */
  size: { width: number; height: number };
  hints: CollectContext;
}

interface LoopResult {
  status: CaptureDone['status'];
  size: { width: number; height: number };
}

/**
 * Settle, collect hints, put the pill where this frame doesn't keep rows, and grab one frame
 * (CAPTURE §2 step 5). Waits while the tab is in the background, puts the scroll back if
 * something moved it, and gives up if the window changed size.
 */
async function grabFrame(
  ctx: LoopContext,
  target: Target,
  index: number,
  frame: {
    docY: number;
    crop: Rect;
    offset: number;
    pill: Extract<NextStep, { kind: 'scroll' }>['pill'];
    /** Estimated total screens for the HUD progress display, or null when single-screen. */
    estimate?: number | null;
    /** How far the page's content has moved down since the capture began (measured after
     * settling), taken off docY so every frame stays in the first frame's coordinates. */
    shift?: () => number;
  },
): Promise<void> {
  const { crop, offset } = frame;
  const stillLoading = await settle();
  const docY = frame.docY - (frame.shift?.() ?? 0);
  // Scroll anchoring may have moved the page while it settled: back to the planned offset
  // before reading text positions, so text and pixels come from the same scroll position.
  if (Math.abs(target.offset - offset) > 0.5) {
    target.scrollTo(offset);
    await frames(2);
  }
  if (stillLoading > 0 && !ctx.warnings.includes(IMAGES_WARNING)) ctx.warnings.push(IMAGES_WARNING);
  // The pill hangs off <html>, outside the walk root, so it never appears in hints.
  ctx.hints.crop = crop;
  ctx.hints.offset = docY;
  const t0 = performance.now();
  const hints = collectHints(ctx.hints);
  const hintsMs = performance.now() - t0;
  if (hintsMs > 50 && !ctx.hints.skipTextRuns) {
    // CAPTURE §11 budget: keep line boxes, drop text runs for the rest of the capture.
    ctx.hints.skipTextRuns = true;
    ctx.warnings.push('Page text was too slow to read; the PDF may not be fully searchable.');
  }
  const isVisibleOnly = ctx.msg.mode === 'visible';
  if (!isVisibleOnly) {
    if (frame.pill === 'top') {
      ctx.pill.set(tr('Finishing'));
      ctx.pill.progress(index + 1, index + 1);
    } else if (frame.estimate && frame.estimate > 1) {
      ctx.pill.set(
        tr('Capturing · screen {n} of ~{total}', { n: index + 1, total: frame.estimate }),
      );
      ctx.pill.progress(index + 1, frame.estimate);
    } else {
      ctx.pill.set(tr('Capturing · screen {n}', { n: index + 1 }));
      ctx.pill.progress(index + 1, frame.estimate ?? null);
    }
    ctx.pill.canStop(index > 0);
    if (frame.pill === 'hidden') ctx.pill.hide();
    else ctx.pill.place(frame.pill);
  }
  const grab: GrabFrame = {
    type: 'sp:grab',
    sessionId: ctx.msg.sessionId,
    index,
    docY,
    crop,
    viewportWidth: innerWidth,
    viewportHeight: innerHeight,
    scrollX,
    scrollY,
    dpr: devicePixelRatio,
    hints,
    hintsMs,
  };
  for (;;) {
    if (document.hidden) {
      // captureVisibleTab would picture whatever tab is in front instead.
      await whileHidden(ctx.cancelled);
      ctx.pill.alert(tr('Paused while this tab was in the background. Continuing.'));
    }
    if (ctx.cancelled()) throw new Cancelled();
    if (innerWidth !== ctx.size.width || innerHeight !== ctx.size.height)
      throw new Abandoned(
        'The window size or zoom changed during the capture, so it stopped and nothing was kept. Capture again.',
      );
    if (Math.abs(target.offset - offset) > 0.5) target.scrollTo(offset);
    await frames(2);
    if (document.hidden || Math.abs(target.offset - offset) > 0.5) continue;
    const res = (await chrome.runtime.sendMessage(grab)) as GrabResult;
    if (frame.pill === 'hidden' && !isVisibleOnly) ctx.pill.show();
    if (res.ok) return;
    if (res.error !== TAB_HIDDEN) throw new Error(res.error);
  }
}

const IMAGES_WARNING = 'Some images had not finished loading when captured and may appear blank.';

/** Waits until the tab is in front again (or the capture is cancelled from the panel). */
async function whileHidden(cancelled: () => boolean): Promise<void> {
  while (document.hidden && !cancelled()) await sleep(250);
}

/** Rows of the target's box the pill covers at the bottom and at the top of the screen. */
function pillReserve(pill: Pill, box: Rect, x0: number, x1: number): PillReserve {
  const covers = (s: { x0: number; x1: number }) => s.x0 < x1 && s.x1 > x0;
  const b = pill.strip('bottom');
  const t = pill.strip('top');
  const clamp = (v: number) => Math.max(0, Math.min(box.height, Math.ceil(v)));
  return {
    bottom: covers(b) ? clamp(box.y + box.height - (innerHeight - b.height)) : 0,
    top: covers(t) ? clamp(t.height - box.y) : 0,
  };
}

const stoppedWarning = (frames: number) =>
  `You stopped the capture after ${frames} screen${frames === 1 ? '' : 's'}; the rest was not captured.`;

/**
 * Background capture: the page stays where the user is. Each screen-sized region of the
 * page's layout is read (text, line boxes) and pictured by the debugger in turn, from
 * `startY` to the bottom; nothing scrolls. Uses timer-safe settling so switching tabs never
 * stalls on paused `requestAnimationFrame`.
 */
async function captureQuiet(
  ctx: LoopContext,
  target: Target,
  startY = 0,
): Promise<LoopResult> {
  const el = target.el;
  // An expanded scroll area: its content starts at its own top, laid out in full.
  const box = el ? contentBox(el) : target.crop;
  const height = () => (el ? el.scrollHeight : target.scrollHeight);
  // Viewport y of content row 0 (the page's own scroll offset for the document).
  const originY = () => (el ? contentBox(el).y : box.y - target.offset);
  const limits = ctx.msg.limits ?? DEFAULT_LIMITS;
  if (startY > 0) hideFixedTop(ctx.log);
  const startHeight = height();
  let y = startY;
  let index = 0;
  for (; ; index++) {
    await ctx.waitIfPaused();
    if (ctx.cancelled()) throw new Cancelled();
    if (ctx.stopped()) {
      if (index === 0) throw new Cancelled();
      ctx.warnings.push(stoppedWarning(index));
      break;
    }
    const total = height();
    if (y >= total - 0.5) break;
    const capturedHeight = y - startY;
    if (index >= limits.maxScreens || capturedHeight >= limits.maxHeight) {
      ctx.warnings.push(
        `The page is longer than ScreenScroll captures at once; it stopped after ${index} screens (${Math.round(capturedHeight)} px).`,
      );
      break;
    }
    const h = Math.min(innerHeight, total - y);
    const bandTop = originY() + y;
    const stillLoading = await settle(true, { top: bandTop, bottom: bandTop + h });
    if (stillLoading > 0 && !ctx.warnings.includes(IMAGES_WARNING)) ctx.warnings.push(IMAGES_WARNING);
    // The region in viewport coordinates (below the screen is fine: layout boxes exist).
    const crop = { x: box.x, y: originY() + y, width: box.width, height: h };
    const docY = y - startY;
    ctx.hints.crop = crop;
    ctx.hints.offset = docY;
    const t0 = performance.now();
    const hints = collectHints(ctx.hints);
    const hintsMs = performance.now() - t0;
    const est = Math.min(
      limits.maxScreens,
      estimateScreens(
        Math.min(Math.max(0, total - startY), limits.maxHeight),
        Math.max(1, innerHeight),
        index + 1,
      ),
    );
    ctx.pill.set(
      tr('Capturing in the background · screen {n} of ~{total}', { n: index + 1, total: est }),
    );
    ctx.pill.progress(index + 1, est);
    ctx.pill.canStop(index > 0);
    const clipX = box.x + scrollX;
    const clipY = originY() + scrollY + y;
    const beyondViewport =
      clipX < scrollX - 0.5 ||
      clipY < scrollY - 0.5 ||
      clipX + box.width > scrollX + innerWidth + 0.5 ||
      clipY + h > scrollY + innerHeight + 0.5;
    // Fixed elements only paint inside the live viewport band; only hide the pill on the
    // frame(s) whose clip overlaps the pill itself, so it doesn't blink on every frame.
    const pillRect = ctx.pill.host.getBoundingClientRect();
    const overlapsPill =
      pillRect.height > 0 &&
      clipY < scrollY + pillRect.bottom + 4 &&
      clipY + h > scrollY + pillRect.top - 4 &&
      clipX < scrollX + pillRect.right + 4 &&
      clipX + box.width > scrollX + pillRect.left - 4;
    if (overlapsPill) {
      ctx.pill.hide();
      await nextPaint(true);
    }
    const res = (await chrome.runtime.sendMessage({
      type: 'sp:grab',
      sessionId: ctx.msg.sessionId,
      index,
      docY,
      crop: { x: 0, y: 0, width: box.width, height: h },
      viewportWidth: box.width,
      viewportHeight: innerHeight,
      scrollX,
      scrollY,
      hints,
      hintsMs,
      clip: { x: clipX, y: clipY, width: box.width, height: h },
      beyondViewport,
      dpr: devicePixelRatio,
    } satisfies GrabFrame)) as GrabResult;
    if (overlapsPill) ctx.pill.show();
    if (!res.ok) throw new Error(res.error);
    y += h;
  }
  if (Math.abs(height() - startHeight) > 2)
    ctx.warnings.push(
      'The page changed height while it was captured in the background; if something looks stretched or doubled, capture it on screen instead.',
    );
  return { status: 'complete', size: { width: box.width, height: Math.max(0, y - startY) } };
}

const expanded = new WeakSet<Element>();

/**
 * Draws a scroll area in full for a background capture: its height becomes its content's,
 * nothing clips it, and fixed or absolute boxes it sits in may grow downwards. Every change
 * goes through the log, so the page is put back afterwards, and it is checked: when the
 * area still scrolls, it is undone and false is returned.
 */
function expandForQuiet(log: MutationLog, target: Target): boolean {
  const el = target.el as HTMLElement | null;
  if (!el) return true;
  const full = el.scrollHeight;
  const before = log.size;
  const grow = (e: HTMLElement, h: number | null) => {
    if (h !== null) log.setStyle(e, 'height', `${h}px`);
    log.setStyle(e, 'max-height', 'none');
    log.setStyle(e, 'overflow', 'visible');
    const cs = getComputedStyle(e);
    if (cs.position === 'fixed' || cs.position === 'absolute') log.setStyle(e, 'bottom', 'auto');
  };
  const top = el.scrollTop;
  log.record(() => {
    el.scrollTop = top;
  });
  grow(el, full + (el.offsetHeight - el.clientHeight));
  // Ancestors that clip or hold a fixed height would cut it off again.
  for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
    const cs = getComputedStyle(a);
    if (cs.overflowY !== 'visible' || cs.maxHeight !== 'none' || a === document.body) grow(a, null);
    if (cs.height !== 'auto' && a.scrollHeight > a.clientHeight + 1) log.setStyle(a, 'height', 'auto');
  }
  log.setStyle(document.documentElement, 'overflow', 'visible');
  // Fixed backdrops (a viewer's dark shade) only cover the window: below it the area would
  // show the page behind. Its look on screen, made solid, goes with it instead.
  const behind = seenBehind(el);
  if (behind) log.setStyle(el, 'background-color', behind);
  void el.offsetHeight;
  const ok = el.scrollHeight <= el.clientHeight + 2;
  if (!ok) {
    log.restoreSince(before);
    return false;
  }
  expanded.add(el);
  return true;
}

/**
 * The colour an element's background shows on screen: its own, over whatever is stacked
 * behind it at its middle (backdrops and the page), composited until opaque.
 */
function seenBehind(el: Element): string | null {
  const r = el.getBoundingClientRect();
  const stack = document
    .elementsFromPoint(r.left + Math.min(4, r.width / 2), r.top + Math.min(4, r.height / 2))
    .filter((e) => e === el || !el.contains(e));
  const start = stack.indexOf(el);
  const layers = [el, ...stack.slice(start + 1), document.documentElement];
  // Front to back: remaining = how much of what is behind still shows through.
  let [cr, cg, cb, remaining] = [0, 0, 0, 1];
  for (const e of layers) {
    const c = parseColor(getComputedStyle(e).backgroundColor);
    if (!c || c[3] === 0) continue;
    const a = c[3] * remaining;
    cr += c[0] * a;
    cg += c[1] * a;
    cb += c[2] * a;
    remaining *= 1 - c[3];
    if (remaining < 0.01) break;
  }
  // The canvas behind everything is white.
  cr += 255 * remaining;
  cg += 255 * remaining;
  cb += 255 * remaining;
  const own = parseColor(getComputedStyle(el).backgroundColor);
  if (own && own[3] === 1) return null;
  return `rgb(${Math.round(cr)}, ${Math.round(cg)}, ${Math.round(cb)})`;
}

function parseColor(css: string): [number, number, number, number] | null {
  const m = /rgba?\(([^)]+)\)/.exec(css);
  if (!m) return null;
  const p = m[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
  return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
}

/** The content box of an element, in viewport CSS px (inside borders, no scrollbar). */
function contentBox(el: Element): Rect {
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const left = parseFloat(cs.borderLeftWidth) || 0;
  const top = parseFloat(cs.borderTopWidth) || 0;
  return { x: r.left + left, y: r.top + top, width: el.clientWidth, height: el.clientHeight };
}

/**
 * Two elements of the captured scroller, at the bottom edge and halfway up what this frame
 * kept, that sit in normal flow: not fixed, sticky or absolutely placed, nor transformed
 * (virtual lists move recycled rows that way), nor inside such. Two, so a shift is believed
 * only when both moved the same way.
 */
function pickAnchors(
  root: Element | null,
  box: Rect,
  top: number,
  bottom: number,
  absTop: (el: Element) => number,
): Array<{ el: Element; y: number }> {
  const out: Array<{ el: Element; y: number }> = [];
  for (const y of [box.y + bottom - 3, box.y + (top + bottom) / 2]) {
    let found: Element | null = null;
    for (const fx of [0.5, 0.3, 0.7]) {
      for (const el of document.elementsFromPoint(box.x + box.width * fx, y)) {
        if (root && !root.contains(el)) continue;
        if (out.some((a) => a.el === el)) continue;
        const r = el.getBoundingClientRect();
        if (r.height < 2 || r.height > box.height * 0.8) continue;
        if (inFlow(el, root)) {
          found = el;
          break;
        }
      }
      if (found) break;
    }
    if (found) out.push({ el: found, y: absTop(found) });
  }
  return out.length === 2 ? out : [];
}

function inFlow(el: Element, root: Element | null): boolean {
  for (let a: Element | null = el; a && a !== root && a !== document.body; a = a.parentElement) {
    const cs = getComputedStyle(a);
    if (cs.position !== 'static' && cs.position !== 'relative') return false;
    if (cs.transform !== 'none') return false;
  }
  return true;
}

/**
 * Seam check shared by full-page and region captures: content loaded or resized above the
 * screen (lazy timelines, ads) shifts everything below so scroll offsets no longer match
 * earlier frames. Anchoring two normal-flow elements in the kept strip lets us measure that
 * shift and realign subsequent frames.
 */
function createShiftTracker(target: Target, box: Rect) {
  let shift = 0;
  let anchors: Array<{ el: Element; y: number }> = [];
  const absTop = (el: Element) => el.getBoundingClientRect().top - box.y + target.offset;
  return {
    measure: () => {
      if (anchors.length === 2 && anchors.every((a) => a.el.isConnected)) {
        const [d1, d2] = anchors.map((a) => absTop(a.el) - a.y) as [number, number];
        // Both moved, the same way: content above changed size. Anything else (a recycled
        // row, one element resized) is not a reason to move the frame.
        if (Math.abs(d1) >= 1 && Math.abs(d1 - d2) <= 1) shift += d1;
      }
      return shift;
    },
    update: (top: number, bottom: number, xBox: Rect = box) => {
      anchors = pickAnchors(target.el, xBox, top, bottom, absTop);
    },
    get total() {
      return shift;
    },
  };
}

/** Full page or visible area of a scroll target (CAPTURE §2, §9). */
async function captureScroll(
  ctx: LoopContext,
  target: Target,
  visibleOnly: boolean,
): Promise<LoopResult> {
  const initialScrollHeight = target.scrollHeight;
  const box = target.crop;
  const reserve = visibleOnly
    ? { top: 0, bottom: 0 }
    : pillReserve(ctx.pill, box, box.x, box.x + box.width);
  // The visible area is a one-screen page that doesn't scroll.
  const start = visibleOnly ? target.offset : 0;
  let covered: number | null = null;
  let lastOffset: number | null = null;
  const limits = ctx.msg.limits ?? DEFAULT_LIMITS;
  const tracker = createShiftTracker(target, box);
  for (let index = 0; ; index++) {
    await ctx.waitIfPaused();
    if (ctx.cancelled()) throw new Cancelled();
    if (ctx.stopped()) {
      if (index === 0) throw new Cancelled();
      ctx.warnings.push(stoppedWarning(index));
      break;
    }
    const end = visibleOnly ? start + box.height : target.scrollHeight;
    const step = nextStep(
      {
        viewportHeight: box.height,
        scrollHeight: end,
        maxScroll: visibleOnly ? start : target.maxScroll,
        start,
        coveredTo: covered,
        framesTaken: index,
        initialScrollHeight: visibleOnly ? end : initialScrollHeight,
      },
      ctx.msg.limits,
      reserve,
    );
    if (step.kind === 'stop') {
      if (step.warning) ctx.warnings.push(step.warning);
      break;
    }
    if (!visibleOnly) target.scrollTo(step.y);
    // Before settling: the freeze stylesheet gives every property a 1 ms transition, so
    // `visibility: hidden` only takes effect a frame later.
    if (index === 1 && !visibleOnly) hideFixedTop(ctx.log);
    const measured = target.offset;
    if (!visibleOnly && isStuck(step.y, measured, lastOffset)) {
      ctx.warnings.push(STUCK_WARNING);
      break;
    }
    const { top, bottom } = step.keep;
    const usableStep = Math.max(1, box.height - (step.pill === 'hidden' ? 0 : reserve.bottom));
    const estimate = visibleOnly
      ? 1
      : Math.min(
          limits.maxScreens,
          estimateScreens(Math.min(end - start, limits.maxHeight), usableStep, index + 1),
        );
    await grabFrame(ctx, target, index, {
      docY: measured + top - start,
      crop: { x: box.x, y: box.y + top, width: box.width, height: bottom - top },
      offset: measured,
      pill: step.pill,
      estimate,
      shift: visibleOnly ? undefined : tracker.measure,
    });
    covered = Math.max(covered ?? 0, measured + bottom);
    lastOffset = measured;
    if (!visibleOnly) tracker.update(top, bottom);
  }
  if (Math.round(tracker.total) !== 0)
    ctx.warnings.push(
      `The page moved by ${Math.round(Math.abs(tracker.total))} px while capturing (something above loaded or changed size); the screens were lined up again at the seams.`,
    );
  return {
    status: 'complete',
    size: {
      width: box.width,
      height: visibleOnly ? box.height : target.scrollHeight - tracker.total,
    },
  };
}

/** Selection and element modes: only the region, stitched across as many frames as needed. */
async function captureRegion(
  ctx: LoopContext,
  target: Target,
  region: Region,
): Promise<LoopResult> {
  const size = { width: region.x1 - region.x0, height: region.y1 - region.y0 };
  const box = target.crop;
  const reserve = pillReserve(ctx.pill, box, region.x0, region.x1);
  const limits = ctx.msg.limits ?? DEFAULT_LIMITS;
  // A fixed header would cover the region's top in every frame unless the region starts at
  // the very top of the page, where the header is part of what was selected.
  if (region.y0 > 0) hideFixedTop(ctx.log);
  let covered: number | null = null;
  const tracker = createShiftTracker(target, box);
  for (let index = 0; ; index++) {
    await ctx.waitIfPaused();
    if (ctx.cancelled()) throw new Cancelled();
    if (ctx.stopped()) {
      if (index === 0) throw new Cancelled();
      ctx.warnings.push(stoppedWarning(index));
      break;
    }
    const prevShift = tracker.total;
    const shiftedRegion: Region = {
      ...region,
      y0: region.y0 + prevShift,
      y1: region.y1 + prevShift,
    };
    const step = nextStep(
      {
        viewportHeight: box.height,
        scrollHeight: shiftedRegion.y1,
        maxScroll: target.maxScroll,
        start: shiftedRegion.y0,
        coveredTo: covered,
        framesTaken: index,
        initialScrollHeight: shiftedRegion.y1,
      },
      ctx.msg.limits,
      reserve,
    );
    if (step.kind === 'stop') {
      if (step.reason !== 'done')
        ctx.warnings.push(
          `The selection is longer than the capture limit; captured the first ${index} screens.`,
        );
      break;
    }
    target.scrollTo(step.y);
    await frames(2);
    const offset = target.offset;
    const { top, bottom } = step.keep;
    const view = { ...box, y: box.y + top, height: bottom - top };
    const f = regionFrame(shiftedRegion, view, offset + top, covered ?? shiftedRegion.y0);
    if (!f) {
      ctx.warnings.push(STUCK_WARNING);
      break;
    }
    const usableStep = Math.max(1, box.height - (step.pill === 'hidden' ? 0 : reserve.bottom));
    const estimate = Math.min(
      limits.maxScreens,
      estimateScreens(Math.min(size.height, limits.maxHeight), usableStep, index + 1),
    );
    // `f.docY + prevShift` is the unshifted region-relative y; `grabFrame` subtracts the
    // settled `tracker.measure()` total so mid-capture shifts realign the seam cleanly.
    await grabFrame(ctx, target, index, {
      docY: f.docY + prevShift,
      crop: f.crop,
      offset,
      pill: step.pill,
      estimate,
      shift: tracker.measure,
    });
    covered = f.coveredTo;
    tracker.update(f.crop.y - box.y, f.crop.y - box.y + f.crop.height, {
      ...box,
      x: f.crop.x,
      width: f.crop.width,
    });
  }
  if (Math.round(tracker.total) !== 0)
    ctx.warnings.push(
      `The page moved by ${Math.round(Math.abs(tracker.total))} px while capturing (something above loaded or changed size); the screens were lined up again at the seams.`,
    );
  return { status: 'complete', size };
}

/** CAPTURE §3: the document, or the largest inner scroller when that is what scrolls. */
function pickTarget(): Target {
  const se = document.scrollingElement ?? document.documentElement;
  const candidates: ScrollCandidate[] = [];
  const els: Element[] = [];
  // Whatever is in front at the middle of the screen: a viewer over a file list, an opened
  // mail over the inbox (CAPTURE §3).
  const front = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  for (const el of document.querySelectorAll('body *')) {
    if (!isScroller(el)) continue;
    const r = el.getBoundingClientRect();
    candidates.push({
      atCenter: !!front && el.contains(front),
      id: els.length,
      rect: {
        x: r.left + el.clientLeft,
        y: r.top + el.clientTop,
        width: el.clientWidth,
        height: el.clientHeight,
      },
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    });
    els.push(el);
  }
  const choice = chooseScrollTarget({
    viewport: { width: innerWidth, height: innerHeight },
    docScrollHeight: se.scrollHeight,
    candidates,
  });
  return choice.kind === 'element' ? elementTarget(els[choice.id]!) : documentTarget();
}

/** CAPTURE §4, §6: freeze motion, flatten sticky, drop bottom bars and fixed backgrounds. */
/**
 * Returns warnings, e.g. for overlays it leaves in place; with `hideOverlays` (the overlay
 * killer) it hides them instead, and says how many.
 */
function prepare(
  log: MutationLog,
  target: Target,
  hideOverlays = false,
  visibleOnly = false,
): string[] {
  let overlays = 0;
  const hide = (el: HTMLElement) => {
    overlays++;
    // display, not visibility: a modal <dialog>'s ::backdrop only goes with the dialog box.
    if (hideOverlays) log.setStyle(el, 'display', 'none');
  };
  if (!visibleOnly) {
    const style = document.createElement('style');
    style.textContent = FREEZE_CSS;
    document.documentElement.append(style);
    log.record(() => style.remove());
    // The stylesheet only affects animations that start from now on; jump the running ones
    // (fade-ins, already-started transitions) to their end state. Infinite CSS animations are
    // finite now (iteration count 1), so finish() works on them; anything else is skipped.
    for (const a of document.getAnimations()) {
      try {
        a.finish();
      } catch {
        // Infinite script-driven animations can't be finished.
      }
    }

    for (const v of document.querySelectorAll('video')) {
      if (!v.paused) {
        v.pause();
        log.record(() => void v.play().catch(() => undefined));
      }
    }
  }

  const vpArea = innerWidth * innerHeight;
  for (const el of document.querySelectorAll<HTMLElement>('body *')) {
    const cs = getComputedStyle(el);
    if (!visibleOnly && cs.backgroundAttachment === 'fixed')
      log.setStyle(el, 'background-attachment', 'scroll');
    if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
    if (target.el && (el === target.el || el.contains(target.el))) continue;
    const r = el.getBoundingClientRect();
    if (r.width * r.height > 0.8 * vpArea) {
      if (cs.position === 'fixed' && isBackdrop(el, cs)) hide(el);
      continue;
    }
    if (cs.position === 'sticky') {
      // A visible-area capture takes one screen: keep sticky headers where they are so the
      // page doesn't visibly flinch and the screenshot matches what is on screen.
      if (!visibleOnly) {
        log.setStyle(el, 'position', 'relative');
        for (const side of ['top', 'right', 'bottom', 'left']) log.setStyle(el, side, 'auto');
      }
    } else if (isMidViewportOverlay(r, cs)) {
      // Modals and pop-ups are content the user may want; leave them, but say so (CAPTURE §4).
      hide(el);
    } else if (r.top >= innerHeight / 2) {
      // Bottom-anchored bars (cookie notices, chat bubbles) are hidden in multi-frame captures.
      if (!visibleOnly) log.setStyle(el, 'visibility', 'hidden');
    } else if (!visibleOnly) {
      el.dataset.spFixedTop = '1';
      log.record(() => delete el.dataset.spFixedTop);
    }
  }
  if (!overlays) return [];
  return hideOverlays
    ? [`${overlays} pop-up ${overlays === 1 ? 'layer was' : 'layers were'} hidden for this capture.`]
    : [OVERLAY_WARNING];
}

const DIALOG = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]';

/**
 * A layer over the whole viewport that belongs to a pop-up: it holds a dialog, or it is a
 * see-through dimming sheet (no text or media of its own) lying on top of the page at both
 * sides. An app's own full-screen shell (a document viewer) has content, so it is neither.
 */
function isBackdrop(el: HTMLElement, cs: CSSStyleDeclaration): boolean {
  if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false;
  if (el.matches(DIALOG) || el.querySelector(DIALOG)) return true;
  if (el.innerText.trim() || el.querySelector('img, video, canvas, iframe, svg')) return false;
  const alpha = Number(/rgba?\([^)]*[,/]\s*([\d.]+)\s*\)/.exec(cs.backgroundColor)?.[1] ?? 1);
  if (!(Number(cs.opacity) < 1 || (alpha > 0 && alpha < 0.95))) return false;
  const on = (x: number) => {
    const hit = document.elementFromPoint(x, innerHeight / 2);
    return !!hit && (hit === el || el.contains(hit));
  };
  return on(0.03 * innerWidth) && on(0.97 * innerWidth);
}

/** A visible fixed box floating in the middle band of the viewport, not anchored to an edge. */
function isMidViewportOverlay(r: DOMRect, cs: CSSStyleDeclaration): boolean {
  if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false;
  return r.top > 0.1 * innerHeight && r.bottom < 0.9 * innerHeight && r.height > 0.15 * innerHeight;
}

/**
 * CAPTURE §5: lazy images load eagerly; `data-src` style URLs are copied in only when the
 * current `src` is empty or a placeholder.
 */
function eagerLoadImages(log: MutationLog): boolean {
  let promoted = false;
  const setAttr = (el: Element, name: string, value: string) => {
    promoted = true;
    const old = el.getAttribute(name);
    log.record(() => (old === null ? el.removeAttribute(name) : el.setAttribute(name, old)));
    el.setAttribute(name, value);
  };
  for (const img of document.querySelectorAll('img')) {
    if (img.loading === 'lazy') setAttr(img, 'loading', 'eager');
    if (isPlaceholderSrc(img.getAttribute('src'))) {
      const real = LAZY_SRC_ATTRS.map((a) => img.getAttribute(a)).find((v) => v);
      if (real) setAttr(img, 'src', real);
    }
  }
  for (const el of document.querySelectorAll('img, picture > source')) {
    if (el.getAttribute('srcset')) continue;
    const real = LAZY_SRCSET_ATTRS.map((a) => el.getAttribute(a)).find((v) => v);
    if (real) setAttr(el, 'srcset', real);
  }
  return promoted;
}

/**
 * CAPTURE §5 preload pass: scroll through quickly so scroll-triggered loaders fire.
 * Stops at `maxScreens` (no point loading what capture won't reach; capture warns about
 * that itself) or after 60 s, which returns a warning.
 */
async function preloadPass(
  target: Target,
  cancelled: () => boolean,
  waitIfPaused: () => Promise<void>,
  maxScreens: number,
  from = 0,
  to = Infinity,
): Promise<string | null> {
  const started = performance.now();
  const step = Math.max(1, Math.floor(target.crop.height * 0.9));
  for (let y = from, screens = 0; ; y += step, screens++) {
    await waitIfPaused();
    if (cancelled()) return null;
    if (y >= target.scrollHeight - target.crop.height || y >= to) return null;
    if (screens >= maxScreens) return null;
    if (performance.now() - started > 60_000) {
      return 'Preloading stopped after 60 s; images further down may be missing.';
    }
    if (Math.abs(target.offset - y) > 0.5) target.scrollTo(y);
    await sleep(120);
  }
}

/** CAPTURE §13: cross-origin iframes are captured as pixels only; count visible ones to warn. */
function unreadableIframes(): number {
  let n = 0;
  for (const f of document.querySelectorAll('iframe')) {
    const r = f.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    // Cross-origin frames give null (or throw in some browsers).
    let readable: boolean;
    try {
      readable = !!f.contentDocument;
    } catch {
      readable = false;
    }
    if (!readable) n++;
  }
  return n;
}

/** Sets `overflow: visible` on html/body when either hides vertical overflow. */
function unlockScroll(log: MutationLog): boolean {
  let changed = false;
  for (const el of [document.documentElement, document.body]) {
    const oy = getComputedStyle(el).overflowY;
    if (oy === 'hidden' || oy === 'clip') {
      log.setStyle(el, 'overflow', 'visible');
      changed = true;
    }
  }
  return changed;
}

/** Top-anchored fixed headers appear in frame 1 only (CAPTURE §4). */
function hideFixedTop(log: MutationLog): void {
  for (const el of document.querySelectorAll<HTMLElement>('[data-sp-fixed-top]')) {
    log.setStyle(el, 'visibility', 'hidden');
  }
}

/**
 * CAPTURE §7: two frames, visible images loaded and decoded (1.5 s cap), then a short dwell.
 * Returns how many visible images were still incomplete, so the caller can warn.
 * When `allowHidden` is true (background/quiet capture), uses a timer fallback so switching
 * tabs never stalls on paused `requestAnimationFrame`.
 */
/** Settings → Capture speed (set when a capture starts). */
let timing = { settleMs: 150, frameImageWaitMs: 1500, pageImageWaitMs: 5000 };

async function settle(
  allowHidden = false,
  band: { top: number; bottom: number } = { top: 0, bottom: innerHeight },
): Promise<number> {
  if (allowHidden) {
    if (document.hidden) await sleep(32);
    else await Promise.race([frames(2), sleep(80)]);
  } else {
    await frames(2);
  }
  const visible = [...document.images].filter((img) => {
    const r = img.getBoundingClientRect();
    return r.bottom > band.top && r.top < band.bottom && r.width > 0;
  });
  const pending = await waitForImages(visible, timing.frameImageWaitMs);
  await sleep(timing.settleMs);
  return pending;
}

/** Waits for one paint when visible, or a short timer when the tab is hidden. */
async function nextPaint(allowHidden = false): Promise<void> {
  if (!allowHidden) {
    await frames(1);
    return;
  }
  if (document.hidden) {
    await sleep(20);
    return;
  }
  await Promise.race([frames(1), sleep(50)]);
}

/** Waits until the images are loaded and decoded or the timeout passes; returns how many are not. */
async function waitForImages(images: HTMLImageElement[], timeoutMs: number): Promise<number> {
  const isPending = (img: HTMLImageElement) => !!img.currentSrc && !img.complete;
  await Promise.race([
    Promise.all(images.map((img) => img.decode().catch(() => undefined))),
    sleep(timeoutMs),
  ]);
  return images.filter(isPending).length;
}

function frames(n: number): Promise<void> {
  return new Promise((resolve) => {
    const tick = (left: number) => (left ? requestAnimationFrame(() => tick(left - 1)) : resolve());
    tick(n);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
