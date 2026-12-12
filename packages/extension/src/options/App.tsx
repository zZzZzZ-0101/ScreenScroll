import { t, resolveLang, setLang, tMsg } from '@/shared/i18n';
import { RotateCcw, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ensureDebuggerPermission, hasDebugger, shortcutsPageUrl } from '@/shared/capabilities';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  readSettingsFile,
  saveSettings,
  settingsFile,
  type Settings,
} from '@/shared/settings';
import {
  defaultOf,
  labelOf,
  SECTIONS,
  SETTINGS,
  type SettingEntry,
} from '@/shared/settings-schema';
import { DEFAULT_ENGINE } from '@screenscroll/core/ocr';
import { downloadModel } from '@/ocr/client';
import { modelStatus, removeModel, type ModelStatus } from '@/ocr/store';

/**
 * Settings (UI §6): every option with a plain explanation, its default and the value we
 * recommend. Changes save at once; "Reset" puts a setting (or all of them) back.
 */
export function App() {
  const [s, setS] = useState<Settings | null>(null);
  const [undo, setUndo] = useState<{ settings: Settings; text: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const debuggerAvailable = hasDebugger();
  const shortcutsUrl = shortcutsPageUrl();

  useEffect(() => {
    document.title = `${t('Settings')} · ScreenScroll`;
    void loadSettings().then(setS);
  }, []);

  if (!s) return null;

  const apply = async (patch: Partial<Settings>) => {
    // Sharp and In-background capture use the debugger permission; only check when turning
    // one of them on (not when changing unrelated capture settings like Speed).
    const enablingQuiet = !!patch.capture?.quiet && !s.capture.quiet;
    const raisingSharp =
      !!patch.capture &&
      patch.capture.resolution !== 'standard' &&
      patch.capture.resolution !== s.capture.resolution;
    if (enablingQuiet || raisingSharp) {
      if (!debuggerAvailable) {
        setNote(t('Requires Chrome or Edge.'));
        return false;
      }
      const ok = await ensureDebuggerPermission();
      if (!ok) {
        setNote(
          enablingQuiet
            ? t('Capturing in the background needs the permission; it stays on screen.')
            : t('Sharp capture needs the permission; it stays at Standard.'),
        );
        return false;
      }
    }
    setNote(null);
    // The page shows the new language at once; others follow when they next open.
    if (patch.language) setLang(resolveLang(patch.language));
    const next = { ...s, ...patch };
    setS(next);
    void saveSettings(patch);
    return true;
  };
  const resetAll = () => {
    setUndo({ settings: s, text: t('All settings are back to their defaults.') });
    setS(DEFAULT_SETTINGS);
    void saveSettings(DEFAULT_SETTINGS);
  };
  // A one-click change (Reset, Use recommended) keeps the old value one Undo away.
  const applyWithUndo = (patch: Partial<Settings>, text: string) => {
    const before = s;
    void apply(patch).then((done) => done && setUndo({ settings: before, text }));
  };
  const changed = SETTINGS.filter((e) => e.get(s) !== defaultOf(e)).length;

  return (
    <main className="mx-auto max-w-3xl p-6 text-[13px] text-neutral-900 dark:text-neutral-100">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold">{t('Settings')}</h1>
          <p className="text-neutral-500">
            {t('Changes save at once. Each setting shows its default and what we recommend.')}
          </p>
        </div>
        <button
          type="button"
          disabled={!changed}
          onClick={resetAll}
          className="flex shrink-0 items-center gap-1 rounded-md border border-neutral-300 px-2 py-1 hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          <RotateCcw aria-hidden size={14} /> {t('Reset all')}
          {changed ? ` (${changed})` : ''}
        </button>
      </div>

      {note && (
        <p
          role="alert"
          className="mt-3 rounded-md bg-amber-50 p-2 text-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          {note}
        </p>
      )}

      {SECTIONS.map((section) => (
        <section key={section} aria-label={t(section)} className="mt-5">
          <h2 className="pb-2 text-sm font-semibold">{t(section)}</h2>
          <div className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
            {SETTINGS.filter((e) => e.section === section).map((e) => (
              <Row
                key={e.id}
                entry={e}
                settings={s}
                debuggerAvailable={debuggerAvailable}
                onChange={(p) => void apply(p)}
                onOneClick={applyWithUndo}
              />
            ))}
            {section === 'Text recognition' && <OcrModelRow />}
          </div>
        </section>
      ))}

      <section
        aria-label={t('Privacy')}
        className="mt-5 flex gap-2 rounded-lg border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900"
      >
        <ShieldCheck aria-hidden size={18} className="mt-0.5 shrink-0 text-accent" />
        <p className="text-neutral-600 dark:text-neutral-300">
          {t(
            'ScreenScroll never sends your data anywhere. Captures, text recognition and PDFs are made on this computer. The one connection it can make is downloading the text recognition model, once, when you ask; nothing of yours is sent.',
          )}
        </p>
      </section>

      <section
        aria-label={t('Settings file')}
        className="mt-5 flex flex-wrap items-center gap-2 rounded-lg border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900"
      >
        <span className="mr-auto text-neutral-600 dark:text-neutral-300">
          {t('Keep these settings and presets, or move them to another computer.')}
        </span>
        <button
          type="button"
          className="rounded-md border border-neutral-300 px-2 py-1 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob([settingsFile(s)], { type: 'application/json' }),
            );
            const a = document.createElement('a');
            a.href = url;
            a.download = 'screenscroll-settings.json';
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          {t('Save to a file')}
        </button>
        <label className="cursor-pointer rounded-md border border-neutral-300 px-2 py-1 hover:bg-neutral-100 focus-within:outline-2 focus-within:outline-accent dark:border-neutral-700 dark:hover:bg-neutral-800">
          {t('Load from a file')}
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              try {
                const next = readSettingsFile(await file.text());
                setUndo({
                  settings: s,
                  text: t('Settings loaded from {name}.', { name: file.name }),
                });
                setS(next);
                await saveSettings(next);
                setNote(null);
              } catch (err) {
                setNote(err instanceof Error ? err.message : String(err));
              }
            }}
          />
        </label>
      </section>

      <p className="mt-4 text-neutral-500">
        {t('Keyboard shortcuts')}:{' '}
        {shortcutsUrl ? (
          <>
            <button
              type="button"
              className="text-accent underline-offset-2 hover:underline"
              onClick={() => void chrome.tabs.create({ url: shortcutsUrl })}
            >
              {t('change them in the browser')}
            </button>
            .
          </>
        ) : (
          t('Manage shortcuts in Firefox Add-ons (about:addons).')
        )}
      </p>

      {undo && (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-md bg-neutral-900 px-3 py-2 text-white shadow-sm dark:bg-neutral-100 dark:text-neutral-900"
        >
          {undo.text}
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => {
              setS(undo.settings);
              void saveSettings(undo.settings);
              setUndo(null);
            }}
          >
            {t('Undo')}
          </button>
          <button
            type="button"
            aria-label={t('Close')}
            title={t('Close')}
            className="opacity-70 hover:opacity-100"
            onClick={() => setUndo(null)}
          >
            ×
          </button>
        </div>
      )}
    </main>
  );
}

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

/** Settings → Text recognition: the model, kept on this computer, downloaded on request. */
function OcrModelRow() {
  const [status, setStatus] = useState<ModelStatus | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () =>
    void modelStatus(DEFAULT_ENGINE)
      .then(setStatus)
      .catch(() => setStatus(null));
  useEffect(refresh, []);
  const get = async () => {
    setError(null);
    setProgress({ done: 0, total: 1 });
    try {
      await downloadModel((done, total) => setProgress({ done, total }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress(null);
      refresh();
    }
  };
  const remove = async () => {
    await removeModel(DEFAULT_ENGINE);
    refresh();
  };
  const e = DEFAULT_ENGINE;
  return (
    <div className="p-3" role="group" aria-label={t('Text recognition model')}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-medium">{t('Model: {name}', { name: e.name })}</p>
          <p className="text-[12px] text-neutral-500">
            {t('{languages}. {license}. Kept on this computer; downloaded once from {hosts} and checked (SHA-256).', {
              languages: tMsg(e.languages),
              license: e.license,
              hosts: e.baseUrls.map((u) => new URL(u).host).join(' / '),
            })}
          </p>
        </div>
        {status?.ready ? (
          <button type="button" className={`${control} shrink-0`} onClick={() => void remove()}>
            {t('Remove ({size})', { size: mb(status.stored) })}
          </button>
        ) : progress ? null : (
          <button type="button" className={`${control} shrink-0`} onClick={() => void get()}>
            {t('Download ({size})', { size: mb(status?.total ?? 0) })}
          </button>
        )}
      </div>
      <p role="status" className="pt-1 text-[12px] text-neutral-600 dark:text-neutral-300">
        {progress
          ? t('Downloading {done} of {total}', {
              done: mb(progress.done),
              total: mb(progress.total),
            })
          : status?.ready
            ? t('Ready.')
            : t('Not downloaded. Pages without text of their own stay unsearchable until it is.')}
      </p>
      {error && (
        <p role="alert" className="pt-1 text-[12px] text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

const control =
  'rounded-md border border-neutral-300 bg-white px-2 py-1 focus-visible:outline-2 focus-visible:outline-accent dark:border-neutral-700 dark:bg-neutral-900';

function Row({
  entry: e,
  settings: s,
  debuggerAvailable,
  onChange,
  onOneClick,
}: {
  entry: SettingEntry;
  settings: Settings;
  debuggerAvailable: boolean;
  onChange: (patch: Partial<Settings>) => void;
  onOneClick: (patch: Partial<Settings>, text: string) => void;
}) {
  const value = e.get(s);
  const def = defaultOf(e);
  const set = (v: string | number | boolean) => onChange(e.set(s, v));
  const id = `set-${e.id}`;
  const isDebuggerChoiceDisabled = (choiceValue: string | number | boolean) =>
    !debuggerAvailable &&
    ((e.id === 'capture.quiet' && choiceValue === true) ||
      (e.id === 'capture.resolution' && choiceValue !== 'standard'));
  return (
    <div className="grid gap-2 p-3 sm:grid-cols-[1fr_auto]" data-testid={id}>
      <div>
        <label
          htmlFor={e.kind === 'choice' && (e.choices?.length ?? 0) <= 4 ? undefined : id}
          id={`${id}-label`}
          className="font-medium"
        >
          {t(e.label)}
        </label>
        <p className="text-neutral-500">{t(e.help)}</p>
        <p className="pt-0.5 text-[12px] text-neutral-500">
          {t('Default: {value}', { value: t(String(labelOf(e, def))) })} ·{' '}
          {t('Recommended: {value}', { value: t(String(labelOf(e, e.recommended))) })}
          {e.why ? ` — ${t(e.why)}` : ''}
          {e.defaultWhy && def !== e.recommended ? ` ${t(e.defaultWhy)}` : ''}
          {value !== def && (
            <>
              {' · '}
              <button
                type="button"
                className="text-accent underline-offset-2 hover:underline"
                onClick={() =>
                  onOneClick(e.set(s, def), t('“{name}” is back to its default.', { name: t(e.label) }))
                }
              >
                {t('Reset')}
              </button>
            </>
          )}
          {value !== e.recommended && (
            <>
              {' · '}
              <button
                type="button"
                className="text-accent underline-offset-2 hover:underline"
                onClick={() =>
                  onOneClick(
                    e.set(s, e.recommended),
                    t('“{name}” now uses the recommended value.', { name: t(e.label) }),
                  )
                }
              >
                {t('Use recommended')}
              </button>
            </>
          )}
        </p>
      </div>
      <div className="self-center">
        {e.kind === 'toggle' ? (
          <input
            id={id}
            type="checkbox"
            aria-labelledby={`${id}-label`}
            checked={!!value}
            onChange={(ev) => set(ev.target.checked)}
            className="h-4 w-4 accent-[#0e7c7b]"
          />
        ) : e.kind === 'number' ? (
          <span className="flex items-center gap-1">
            <input
              id={id}
              type="number"
              min={e.min}
              max={e.max}
              value={Number(value)}
              onChange={(ev) => set(Number(ev.target.value))}
              className={`${control} w-20`}
            />
            {e.unit}
          </span>
        ) : e.kind === 'text' ? (
          <input
            id={id}
            value={String(value)}
            onChange={(ev) => set(ev.target.value)}
            className={`${control} w-64`}
          />
        ) : (e.choices?.length ?? 0) <= 4 ? (
          <div
            role="radiogroup"
            aria-labelledby={`${id}-label`}
            className="flex flex-wrap rounded-md border border-neutral-200 p-0.5 dark:border-neutral-700"
          >
            {e.choices!.map((c) => {
              const disabled = isDebuggerChoiceDisabled(c.value);
              return (
                <button
                  key={String(c.value)}
                  type="button"
                  role="radio"
                  aria-checked={value === c.value}
                  disabled={disabled}
                  title={disabled ? t('Requires Chrome or Edge.') : undefined}
                  onClick={() => set(c.value)}
                  className={`rounded px-2 py-0.5 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 ${value === c.value ? 'bg-accent font-medium text-white' : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-white'}`}
                >
                  {t(c.label)}
                  {c.value === e.recommended && (
                    <span className="sr-only"> ({t('recommended')})</span>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <select
            id={id}
            value={String(value)}
            onChange={(ev) => set(ev.target.value)}
            className={control}
          >
            {e.choices!.map((c) => (
              <option key={String(c.value)} value={String(c.value)}>
                {t(c.label)}
                {c.value === e.recommended ? ` (${t('recommended')})` : ''}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}
