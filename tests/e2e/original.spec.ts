import { loadImage } from '@napi-rs/canvas';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { expect, test, FIXTURES } from './fixtures';

/**
 * After a capture the Studio opens on the capture as taken, like any screenshot tool
 * (user, 2026-12-03). Pages, marks and suggestions are layers the user opens on purpose.
 */
test.use({ studioStart: 'original', suggestionsOpen: false });

async function capture(context: BrowserContext, sw: Worker, path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${FIXTURES}/${path}`);
  await page.bringToFront();
  const studioPromise = context.waitForEvent('page', {
    predicate: (p) => p.url().includes('/studio.html'),
    timeout: 60_000,
  });
  await sw.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ active: true, url });
    await (
      globalThis as unknown as { __spTest: { capture(id: number): Promise<unknown> } }
    ).__spTest.capture(tab!.id!);
  }, `${FIXTURES}/${path}`);
  const studio = await studioPromise;
  await studio.setViewportSize({ width: 1280, height: 800 });
  await studio.waitForFunction(
    () => 'project' in ((window as unknown as { __spStudio?: object }).__spStudio ?? {}),
    null,
    { timeout: 60_000 },
  );
  return studio;
}

test('the Studio opens on the capture as taken; saving it ignores every PDF setting', async ({
  context,
  serviceWorker,
}) => {
  // PDF settings that change pictures: none of them may touch the original.
  await serviceWorker.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({
      settings: { ...settings, crop: 'auto', pdf: { ...(settings?.pdf ?? {}), filter: 'grey' } },
    });
  });
  const studio = await capture(context, serviceWorker, 'article.html');
  await expect(studio.getByRole('tab', { name: 'Original' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(studio.getByTestId('original-view')).toBeVisible();
  await expect(studio.getByTestId('original-panel')).toContainText('exactly as taken');
  // No pages here: no thumbnails, no page outlines.
  await expect(studio.getByTestId('pages-view')).toHaveCount(0);
  await studio.screenshot({ path: 'e2e-artifacts/original-view.png' });

  await studio.waitForFunction(
    () => 'size' in ((window as unknown as { __spStudio?: object }).__spStudio ?? {}),
  );
  const size = await studio.evaluate(() => {
    const s = (
      window as unknown as {
        __spStudio: { size(): { width: number; height: number; dpr: number } };
      }
    ).__spStudio.size();
    return { w: s.width, h: s.height, dpr: s.dpr };
  });
  // The header's main button saves the image as taken (Ctrl+S does the same).
  await expect(studio.getByRole('button', { name: 'Save image', exact: true })).toBeVisible();
  const dl = studio.waitForEvent('download', { timeout: 60_000 });
  await studio.keyboard.press('Control+s');
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/\.png$/);
  const img = await loadImage(readFileSync((await file.path())!));
  expect(img.width).toBe(Math.round(size.w * size.dpr));
  expect(Math.abs(img.height - Math.round(size.h * size.dpr))).toBeLessThanOrEqual(2);
  // Still in colour although the PDF filter is greyscale: the figure's teal survives.
  const { createCanvas } = await import('@napi-rs/canvas');
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, img.width, img.height).data;
  let coloured = 0;
  for (let i = 0; i < data.length; i += 4 * 37)
    if (Math.abs(data[i]! - data[i + 1]!) > 30 || Math.abs(data[i + 1]! - data[i + 2]!) > 30)
      coloured++;
  expect(coloured).toBeGreaterThan(0);
});

test('more is one step away: the PDF layer, with suggestions folded to one line each', async ({
  context,
  serviceWorker,
}) => {
  const studio = await capture(context, serviceWorker, 'doc-viewer.html');
  await studio.getByRole('button', { name: /Make a PDF for reading or printing/ }).click();
  await expect(studio.getByRole('tab', { name: 'Pages' })).toHaveAttribute('aria-selected', 'true');
  const hints = studio.getByTestId('suggestions');
  await expect(hints).toContainText('Suggestions');
  await expect(hints).toContainText('Document pages found');
  // Folded: the cards themselves are not shown until asked for.
  await expect(studio.getByTestId('sheets')).toHaveCount(0);
  await hints.getByRole('button', { name: /Suggestions/ }).click();
  await expect(studio.getByTestId('sheets')).toContainText('Document pages found');
  await studio.screenshot({ path: 'e2e-artifacts/original-then-pages.png' });
  // The header keeps to the capture: details, keys and theme are in one menu.
  await studio.getByRole('button', { name: 'More', exact: true }).click();
  await expect(studio.getByRole('menuitemcheckbox', { name: /Details/ })).toBeVisible();
  await expect(studio.getByRole('menuitem', { name: /Keyboard shortcuts/ })).toBeVisible();
  await studio.keyboard.press('Escape');
  // And back to the capture as taken, untouched.
  await studio.getByRole('tab', { name: 'Original' }).click();
  await expect(studio.getByTestId('original-view')).toBeVisible();
});

test('Settings can open the Studio on pages instead', async ({ context, serviceWorker }) => {
  await serviceWorker.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...settings, studioStart: 'pages' } });
  });
  const studio = await capture(context, serviceWorker, 'tiny.html');
  await expect(studio.getByRole('tab', { name: 'Pages' })).toHaveAttribute('aria-selected', 'true');
});
