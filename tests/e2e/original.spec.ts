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
  // Save as image, from the capture's own panel (the header's main button is Save PDF…).
  await expect(studio.getByRole('button', { name: 'Save as PDF…', exact: true })).toBeVisible();
  const dl = studio.waitForEvent('download', { timeout: 60_000 });
  await studio
    .getByTestId('original-panel')
    .getByRole('button', { name: /Save as image/ })
    .click();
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
  await studio.getByRole('button', { name: /Adjust the PDF’s pages/ }).click();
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

test('Save as PDF, FireShot-style: pages or one long page, from the capture as taken', async ({
  context,
  serviceWorker,
}) => {
  const { PDFDocument } = await import('pdf-lib');
  const studio = await capture(context, serviceWorker, 'article.html');
  await studio.waitForFunction(
    () => 'slices' in ((window as unknown as { __spStudio?: object }).__spStudio ?? {}),
  );
  const pages = await studio.evaluate(
    () => (window as unknown as { __spStudio: { slices(): unknown[] } }).__spStudio.slices().length,
  );
  // Ctrl+S opens the options; pages is the default layout, with a summary of what is saved.
  await studio.keyboard.press('Control+s');
  const dialog = studio.getByRole('dialog', { name: 'Save as PDF' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /^Pages/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(dialog.getByTestId('save-pdf-summary')).toContainText(`${pages} pages`);
  await expect(dialog.getByTestId('save-pdf-summary')).toContainText('A4 portrait');
  await studio.screenshot({ path: 'e2e-artifacts/save-pdf-dialog.png' });
  // Keys don't act on the capture behind the dialog; Esc closes it.
  await studio.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Pages: the PDF has the pages the summary promised.
  await studio.getByRole('button', { name: 'Save as PDF…', exact: true }).click();
  let dl = studio.waitForEvent('download', { timeout: 90_000 });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  let pdf = await PDFDocument.load(readFileSync((await (await dl).path())!));
  expect(pdf.getPageCount()).toBe(pages);
  await expect(dialog).toHaveCount(0);

  // One long page: the whole capture on a single page.
  await studio
    .getByTestId('original-panel')
    .getByRole('button', { name: /Save as PDF/ })
    .click();
  await dialog.getByRole('radio', { name: /^One long page/ }).click();
  await expect(dialog.getByTestId('save-pdf-summary')).toContainText('1 page');
  // The file name is said before saving.
  await expect(dialog.getByTestId('save-pdf-summary')).toContainText('File name: Article fixture');
  dl = studio.waitForEvent('download', { timeout: 90_000 });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  pdf = await PDFDocument.load(readFileSync((await (await dl).path())!));
  expect(pdf.getPageCount()).toBe(1);

  // "Preview and adjust" goes to the PDF layer.
  await studio.keyboard.press('Control+s');
  // The dialog remembers the layout chosen last time.
  await expect(dialog.getByRole('radio', { name: /^One long page/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await dialog.getByRole('button', { name: /Preview and adjust/ }).click();
  await expect(studio.getByRole('tab', { name: 'Pages' })).toHaveAttribute('aria-selected', 'true');
  // From the PDF layer too, the main button opens the same dialog.
  await studio.keyboard.press('Control+s');
  await expect(dialog).toBeVisible();
});

test('Save as PDF says what to check first: a forced cut and small text', async ({
  context,
  serviceWorker,
}) => {
  const studio = await capture(context, serviceWorker, 'tall-image.html');
  await studio.waitForFunction(
    () => 'slices' in ((window as unknown as { __spStudio?: object }).__spStudio ?? {}),
  );
  await studio.keyboard.press('Control+s');
  const issues = studio.getByTestId('save-pdf-issues');
  await expect(issues).toContainText('Before you save');
  await expect(issues).toContainText('page break');
  await studio.screenshot({ path: 'e2e-artifacts/save-pdf-issues.png' });
  await issues.getByRole('button', { name: 'Review breaks' }).click();
  await expect(studio.getByRole('tab', { name: 'Edit breaks' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});
