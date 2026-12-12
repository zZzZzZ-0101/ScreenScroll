import { blockedReason, PAPERS, type PaperId } from '@screenscroll/core';
import {
  AppWindow,
  BookOpen,
  Crosshair,
  Archive,
  Layers,
  History,
  Keyboard,
  Settings as Gear,
  Monitor,
  PanelTop,
  ScanLine,
  SquareDashedMousePointer,
  TextSelect,
  Timer,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  ensureDebuggerPermission,
  hasDebugger,
  isFileAccessAllowed,
  shortcutsPageUrl,
} from '@/shared/capabilities';
import { lastSession, storageSummary, type SessionRecord } from '@/shared/db';
import type { CaptureMode, CapturePause, CaptureResume } from '@/shared/messages';
import { loadSettings, saveSettings, type Settings } from '@/shared/settings';
import { ThemeSwitch } from '@/shared/ThemeSwitch';
import { t, tMsg } from '@/shared/i18n';

/**
 * UI §1: the small panel under the toolbar icon. One main action, every other way to
 * capture one click away, and the few settings worth changing before a capture.
 */
const MODES: Array<[CaptureMode, string, typeof Monitor, string]> = [
  ['visible', 'Visible', Monitor, 'Only what is on screen now (Alt+Shift+V)'],
  [
    'selection',
    'Area',
    SquareDashedMousePointer,
    'Drag a rectangle; drag past the edge to scroll (Alt+Shift+S)',
  ],
  [
    'lines',
    'Line to line',
    TextSelect,
    'Click the first line, scroll, click the last line: everything between',
  ],
  [
    'element',
    'Element',
    Crosshair,
    'Click one part of the page, like an article or a table (Alt+Shift+E)',
  ],
  [
    'pick-scroller',
    'Panel',
    PanelTop,
    'Click a panel that scrolls by itself: a mail list, a document viewer',
  ],
  ['reader', 'Clean page', BookOpen, 'Article text and images without sidebars or ads'],
];
const DELAYS = [0, 3, 5, 10];

interface RunningCapture {
  sessionId: string;
  tabId: number;
  paused: boolean;
}

export function App() {
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [last, setLast] = useState<SessionRecord | null>(null);
  const [stored, setStored] = useState<{ count: number; bytes: number } | null>(null);
  const [delay, setDelay] = useState(0);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState<RunningCapture | null>(null);
  const debuggerAvailable = hasDebugger();
  const shortcutsUrl = shortcutsPageUrl();

  useEffect(() => {
    void loadSettings().then(setSettings);
    void lastSession()
      .then(setLast)
      .catch(() => setLast(null));
    void storageSummary()
      .then(setStored)
      .catch(() => setStored(null));
    // A capture already running here (perhaps started by accident): offer the way out first.
    void chrome.runtime
      .sendMessage({ type: 'sp:running' })
      .then((r: RunningCapture | null | undefined) => setRunning(r ?? null))
      .catch(() => setRunning(null));
    // Say up front when this page can't be captured, instead of after a click.
    void (async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const info = blockedReason(tab?.url, await isFileAccessAllowed());
      setBlocked(info?.message ?? null);
    })();
  }, []);

  const update = (patch: Partial<Settings>) => {
    // Show the change at once; storage catches up.
    setSettings((s) => s && { ...s, ...patch });
    void saveSettings(patch);
    // Turning the width off keeps the width that was set (1200, 1440…) for turning it on.
    if (patch.capture?.width) rememberWidth(patch.capture.width);
  };
  const widthChoice = (settings?.capture.width || lastWidth()) as Settings['capture']['width'];
  const note = 'pb-1 text-[11px] text-neutral-500';

  async function capture(mode: CaptureMode) {
    if (busy) return; // a double click must not start two captures
    setBusy(true);
    setError(null);
    // The timer is for menus and tooltips; the pickers wait for the user anyway.
    const delayMs = mode === 'full' || mode === 'visible' || mode === 'reader' ? delay * 1000 : 0;
    const res = (await chrome.runtime
      .sendMessage({ type: 'sp:popup-capture', mode, delayMs })
      .catch((e: unknown) => ({ ok: false, error: String(e) }))) as { ok: boolean; error?: string };
    if (res.ok) window.close();
    else {
      setError(res.error ?? t('Capture failed.'));
      setBusy(false);
    }
  }

  const control = async (action: 'stop' | 'cancel') => {
    const r = (await chrome.runtime
      .sendMessage({ type: 'sp:control', action })
      .catch(() => ({ ok: false }))) as { ok: boolean };
    if (r.ok) window.close();
    else {
      // Nothing was running after all (an interrupted capture's leftover): back to normal.
      setRunning(null);
      setError(t('No capture was running on this tab. You can capture it now.'));
    }
  };

  const togglePause = async () => {
    if (!running) return;
    const nextPaused = !running.paused;
    const msg: CapturePause | CaptureResume = nextPaused
      ? { type: 'sp:pause', sessionId: running.sessionId }
      : { type: 'sp:resume', sessionId: running.sessionId };
    const r = (await chrome.runtime.sendMessage(msg).catch(() => ({ ok: false }))) as {
      ok: boolean;
    };
    if (r.ok) {
      setRunning((cur) => cur && { ...cur, paused: nextPaused });
    } else {
      setRunning(null);
      setError(t('No capture was running on this tab. You can capture it now.'));
    }
  };

  const open = (url: string) => {
    void chrome.tabs.create({ url });
    window.close();
  };

  const disabled = busy || !!blocked || !!running;
  const segment = (on: boolean) =>
    `rounded px-2 py-0.5 focus-visible:outline-2 focus-visible:outline-accent ${on ? 'bg-neutral-200 font-medium dark:bg-neutral-700' : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'}`;
  const row = 'flex items-center justify-between gap-2 py-1';

  return (
    <main className="w-80 bg-white p-3 text-[13px] text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100">
      <header className="mb-2 flex items-center justify-between">
        <h1 className="text-sm font-semibold">ScreenScroll</h1>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            title={t('Settings')}
            aria-label={t('Settings')}
            onClick={() => {
              void chrome.runtime.openOptionsPage();
              window.close();
            }}
            className="rounded p-1 text-neutral-500 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent dark:hover:bg-neutral-800"
          >
            <Gear aria-hidden size={16} />
          </button>
          {shortcutsUrl && (
            <button
              type="button"
              title={t('Change keyboard shortcuts')}
              aria-label={t('Change keyboard shortcuts')}
              onClick={() => open(shortcutsUrl)}
              className="rounded p-1 text-neutral-500 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent dark:hover:bg-neutral-800"
            >
              <Keyboard aria-hidden size={16} />
            </button>
          )}
        </div>
      </header>

      {running && (
        <section
          role="alert"
          aria-label={t('Capture in progress')}
          className="mb-2 rounded-lg border border-accent bg-accent/10 p-2"
        >
          <p className="mb-2">
            {running.paused ? t('Capture paused. On the page, press') : t('Capturing this page. On the page, press')}{' '}
            <kbd className="rounded border border-neutral-400 px-1 font-sans text-[11px]">Esc</kbd>{' '}
            {t('to cancel, or:')}
          </p>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => void togglePause()}
              title={running.paused ? t('Resume capture') : t('Pause capture')}
              className="rounded-md border border-neutral-300 px-2 py-1 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent dark:border-neutral-600 dark:hover:bg-neutral-800"
            >
              {running.paused ? t('Resume') : t('Pause')}
            </button>
            <button
              type="button"
              onClick={() => void control('stop')}
              title={t('Stop now and keep what is captured so far')}
              className="flex-1 rounded-md bg-accent px-2 py-1 font-medium text-white hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {t('Stop here')}
            </button>
            <button
              type="button"
              onClick={() => void control('cancel')}
              title={t('Stop and keep nothing')}
              className="rounded-md border border-neutral-300 px-2 py-1 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent dark:border-neutral-600 dark:hover:bg-neutral-800"
            >
              {t('Cancel')}
            </button>
          </div>
        </section>
      )}

      {blocked && (
        <p
          role="alert"
          className="mb-2 rounded-md bg-neutral-100 p-2 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
        >
          {tMsg(blocked)}
        </p>
      )}

      <button
        type="button"
        disabled={disabled}
        onClick={() => void capture('full')}
        className="flex w-full items-center gap-3 rounded-lg bg-accent px-3 py-2.5 text-left text-white hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
      >
        <ScanLine aria-hidden size={22} />
        <span className="flex-1">
          <span className="block text-sm font-medium">{t('Capture full page')}</span>
          <span className="block text-[12px] opacity-85">
            {settings?.afterCapture === 'pdf'
              ? t('Saves a PDF right away')
              : t('Then check the pages and save')}
          </span>
        </span>
        <kbd className="font-sans text-[11px] opacity-75">Alt+Shift+P</kbd>
      </button>

      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {MODES.map(([mode, label, Icon, hint]) => (
          <button
            key={mode}
            type="button"
            title={t(hint)}
            disabled={disabled}
            onClick={() => void capture(mode)}
            className="flex flex-col items-center gap-1 rounded-lg border border-neutral-200 px-1 py-2 text-center hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            <Icon aria-hidden size={18} />
            <span className="leading-tight">{t(label)}</span>
          </button>
        ))}
      </div>

      <section
        aria-label={t('Settings')}
        className="mt-3 border-t border-neutral-200 pt-2 dark:border-neutral-700"
      >
        <div className={row}>
          <span
            id="timer"
            className="flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300"
          >
            <Timer aria-hidden size={14} /> {t('Timer')}
          </span>
          <div
            role="radiogroup"
            aria-labelledby="timer"
            className="flex rounded-md border border-neutral-200 p-0.5 dark:border-neutral-700"
          >
            {DELAYS.map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={delay === d}
                aria-label={d ? t('{n} seconds', { n: d }) : t('No timer')}
                onClick={() => setDelay(d)}
                className={segment(delay === d)}
              >
                {d ? `${d}s` : t('Off')}
              </button>
            ))}
          </div>
        </div>
        {delay > 0 && (
          <p className={note} data-testid="timer-note">
            {t('The timer is for Full page, Visible area and Clean page.')}
          </p>
        )}
        {settings && (
          <>
            <Choice
              id="speed"
              label={t('Speed')}
              title={t(
                'Careful: waits longer for pictures and slow pages. Fast: shorter waits between screens.',
              )}
              value={settings.capture.speed}
              options={[
                ['careful', t('Careful')],
                ['normal', t('Normal')],
                ['fast', t('Fast')],
              ]}
              onChange={(speed) => update({ capture: { ...settings.capture, speed } })}
            />
            <Choice
              id="scrolling"
              label={t('While capturing')}
              title={t(
                'Page stays still: a full-page capture leaves the page where you are. Other modes still scroll.',
              )}
              value={settings.capture.quiet && debuggerAvailable ? 'quiet' : 'screen'}
              options={[
                ['screen', t('Page scrolls')],
                ['quiet', t('Page stays still')],
              ]}
              disabledOption={(v) =>
                v === 'quiet' && !debuggerAvailable ? t('Requires Chrome or Edge.') : undefined
              }
              onChange={(v) => {
                void (async () => {
                  if (v === 'quiet') {
                    const ok = await ensureDebuggerPermission();
                    if (!ok) {
                      setError(
                        t('Capturing in the background needs the permission; it stays on screen.'),
                      );
                      return;
                    }
                  }
                  setError(null);
                  update({ capture: { ...settings.capture, quiet: v === 'quiet' } });
                })();
              }}
            />
            <Choice
              id="sharp"
              label={t('Sharpness')}
              title={t(
                '2× and 3× render the page at a higher density for crisp print. Files are about 2–4× larger.',
              )}
              value={debuggerAvailable ? settings.capture.resolution : 'standard'}
              options={[
                ['standard', '1×'],
                ['high', '2×'],
                ['max', '3×'],
              ]}
              disabledOption={(v) =>
                v !== 'standard' && !debuggerAvailable ? t('Requires Chrome or Edge.') : undefined
              }
              onChange={(resolution) => {
                void (async () => {
                  if (resolution !== 'standard') {
                    const ok = await ensureDebuggerPermission();
                    if (!ok) {
                      setError(t('Sharp capture needs the permission; it stays at Standard.'));
                      return;
                    }
                  }
                  setError(null);
                  update({ capture: { ...settings.capture, resolution } });
                })();
              }}
            />
            <Choice
              id="width"
              label={t('Page width')}
              title={t('A narrower width lays wide pages out again, so text prints bigger.')}
              value={settings.capture.width === 0 ? 'as' : 'set'}
              options={[
                ['as', t('As it is')],
                ['set', `${widthChoice} px`],
              ]}
              onChange={(v) =>
                update({ capture: { ...settings.capture, width: v === 'as' ? 0 : widthChoice } })
              }
            />
            {settings.capture.width !== 0 && (
              <p
                className="pb-1 text-[11px] text-amber-700 dark:text-amber-300"
                data-testid="width-note"
              >
                {t(
                  'The browser window narrows to {w} px while capturing a full page or the visible area, then comes back.',
                  { w: settings.capture.width },
                )}
              </p>
            )}
            {settings.capture.quiet && debuggerAvailable && (
              <p className={note} data-testid="quiet-note">
                {t('Only full-page captures keep the page still; other modes scroll it.')}
              </p>
            )}
            {debuggerAvailable &&
              (settings.capture.quiet || settings.capture.resolution !== 'standard') && (
                <p className={note} data-testid="debugger-note">
                  {t(
                    'While it captures, Chrome shows a bar saying ScreenScroll is debugging this browser. That is how the browser allows it; the bar goes away afterwards.',
                  )}
                </p>
              )}
            <div className={row}>
              <span id="after" className="text-neutral-600 dark:text-neutral-300">
                {t('After capture')}
              </span>
              <div
                role="radiogroup"
                aria-labelledby="after"
                className="flex rounded-md border border-neutral-200 p-0.5 dark:border-neutral-700"
              >
                {(
                  [
                    ['studio', 'Review'],
                    ['pdf', 'Save PDF'],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={settings.afterCapture === v}
                    onClick={() => update({ afterCapture: v })}
                    className={segment(settings.afterCapture === v)}
                  >
                    {t(label)}
                  </button>
                ))}
              </div>
            </div>
            <label className={row}>
              <span className="text-neutral-600 dark:text-neutral-300">{t('Paper')}</span>
              <select
                className="rounded-md border border-neutral-300 bg-white px-2 py-0.5 dark:border-neutral-700 dark:bg-neutral-900"
                value={typeof settings.page.paper === 'string' ? settings.page.paper : 'custom'}
                onChange={(e) =>
                  update({ page: { ...settings.page, paper: e.target.value as PaperId } })
                }
              >
                {typeof settings.page.paper !== 'string' && (
                  <option value="custom" disabled>
                    {t('Custom')}
                  </option>
                )}
                {Object.keys(PAPERS).map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
            </label>
          </>
        )}
      </section>

      {last && (
        <button
          type="button"
          onClick={() =>
            open(chrome.runtime.getURL(`/studio.html?session=${encodeURIComponent(last.id)}`))
          }
          className="mt-2 flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-neutral-600 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent dark:text-neutral-300 dark:hover:bg-neutral-800"
          title={t('Open the last capture in the Studio')}
        >
          <History aria-hidden size={15} className="shrink-0" />
          <span className="truncate">
            {t('Last capture')}: {last.title || last.url}
          </span>
        </button>
      )}

      <button
        type="button"
        onClick={() => open(chrome.runtime.getURL('/batch.html'))}
        className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-neutral-600 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent dark:text-neutral-300 dark:hover:bg-neutral-800"
        title={t('All tabs of this window, or a list of addresses, then one PDF')}
      >
        <Layers aria-hidden size={15} className="shrink-0" />
        <span className="truncate">{t('Capture several pages')}</span>
      </button>

      <button
        type="button"
        onClick={() => open(chrome.runtime.getURL('/window.html'))}
        className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-neutral-600 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent dark:text-neutral-300 dark:hover:bg-neutral-800"
        title={t('A browser window, another app, or the whole screen, as one picture')}
      >
        <AppWindow aria-hidden size={15} className="shrink-0" />
        <span className="truncate">{t('Capture a window')}</span>
      </button>

      <button
        type="button"
        onClick={() => open(chrome.runtime.getURL('/captures.html'))}
        className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-neutral-600 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-accent dark:text-neutral-300 dark:hover:bg-neutral-800"
        title={t('See, reopen or delete what ScreenScroll keeps on this computer')}
      >
        <Archive aria-hidden size={15} className="shrink-0" />
        <span className="truncate">
          {t('Saved captures')}
          {stored &&
            ` · ${stored.count} · ${stored.bytes < 1048576 ? `${Math.round(stored.bytes / 1024)} KB` : `${(stored.bytes / 1048576).toFixed(1)} MB`}`}
        </span>
      </button>

      {error && (
        <p
          role="alert"
          className="mt-2 rounded-md bg-amber-50 p-2 text-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          {tMsg(error)}
        </p>
      )}

      <div className="mt-2 flex items-center justify-between border-t border-neutral-200 pt-2 dark:border-neutral-700">
        <span className="text-neutral-500">{t('Theme')}</span>
        <ThemeSwitch />
      </div>
    </main>
  );
}

const WIDTH_KEY = 'ss-last-width';
function lastWidth(): number {
  try {
    return Number(localStorage.getItem(WIDTH_KEY)) || 1000;
  } catch {
    return 1000;
  }
}
function rememberWidth(w: number) {
  try {
    localStorage.setItem(WIDTH_KEY, String(w));
  } catch {
    // A blocked storage only means the popup offers 1000 px next time.
  }
}

/** One labelled row of segmented choices, the panel's way to show an option at a glance. */
function Choice<T extends string>(p: {
  id: string;
  label: string;
  title: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  disabledOption?: (v: T) => string | undefined;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-1" title={p.title}>
      <span id={p.id} className="text-neutral-600 dark:text-neutral-300">
        {p.label}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={p.id}
        className="flex rounded-md border border-neutral-200 p-0.5 dark:border-neutral-700"
      >
        {p.options.map(([v, label]) => {
          const reason = p.disabledOption?.(v);
          return (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={p.value === v}
              disabled={!!reason}
              title={reason}
              onClick={() => p.onChange(v)}
              className={`rounded px-2 py-0.5 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 ${
                p.value === v
                  ? 'bg-neutral-200 font-medium dark:bg-neutral-700'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
