import { ZH_CN } from './zh-CN';

/**
 * Interface languages (M7): English is the source; Simplified Chinese is a lookup from the
 * English text, so anything not yet translated still reads, in English. `{name}` marks a
 * value filled in at run time.
 */
export type Lang = 'en' | 'zh-CN';
export type LangSetting = 'auto' | Lang;

let lang: Lang = 'en';

export function resolveLang(setting: LangSetting, browser = navigator.language): Lang {
  if (setting !== 'auto') return setting;
  return browser.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

export function setLang(l: Lang): void {
  lang = l;
  if (typeof document !== 'undefined') document.documentElement.lang = l === 'zh-CN' ? 'zh-CN' : 'en';
}

/**
 * A message made outside the interface (core, the capture, the background), in English,
 * sometimes "Page 5: …" or with numbers in it: translated when known, else as written.
 * Messages with numbers are keyed with {0}, {1}… in their place.
 */
export function tMsg(text: string): string {
  if (lang === 'en') return text;
  const page = /^Page (\d+): ([\s\S]*)$/.exec(text);
  if (page) return t('Page {n}: {text}', { n: page[1]!, text: tMsg(page[2]!) });
  const failed = /^Capture failed: ([\s\S]*)$/.exec(text);
  if (failed) return t('Capture failed: {why}', { why: tMsg(failed[1]!) });
  if (text in ZH_CN) return t(text);
  const nums: string[] = [];
  const key = text.replace(/\d+(?:\.\d+)?/g, (n) => `{${nums.push(n) - 1}}`);
  const zh = ZH_CN[key];
  return zh ? zh.replace(/\{(\d+)\}/g, (_, i: string) => nums[Number(i)] ?? '') : text;
}

/** A date in the interface's language, not the browser's, so one page doesn't mix the two. */
export function formatDate(d: Date | number | string, opts?: Intl.DateTimeFormatOptions): string {
  return new Date(d).toLocaleString(lang === 'zh-CN' ? 'zh-CN' : undefined, opts);
}

/** The text in the current language, with `{name}` filled from `vars`. */
export function t(text: string, vars?: Record<string, string | number>): string {
  let out = lang === 'zh-CN' ? (ZH_CN[text] ?? text) : text;
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
  return out;
}
