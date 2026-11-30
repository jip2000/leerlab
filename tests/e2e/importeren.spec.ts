import { expect, test, type Page } from '@playwright/test';

const fx = (name: string) => `tests/fixtures/woorden/${name}`;

async function kies(page: Page, files: string | string[]) {
  await page.goto('/#/lijsten/importeren');
  await page.getByLabel('Bestand met woordjes kiezen').setInputFiles(files);
}

/** Alle units aanvinken (als het bestand units heeft) en het aantal woorden controleren. */
async function verwacht(page: Page, aantal: number) {
  const alles = page.getByRole('button', { name: 'Alle units aanvinken' });
  await expect(page.getByRole('button', { name: /^Lijst opslaan met \d+ woorden$/ })).toBeVisible();
  if ((await alles.isVisible()) && (await alles.isEnabled())) await alles.click();
  await expect(page.getByRole('button', { name: `Lijst opslaan met ${aantal} woorden` })).toBeVisible();
}

test.describe('elk soort bestand importeren', () => {
  const gevallen: [string, number][] = [
    ['documenten-app-1000.docx', 1000],
    ['documenten-app-1000.md', 1000],
    ['documenten-app-1000.html', 1000],
    ['documenten-app-1000.pdf', 1000],
    ['frans-tabellen.pdf', 6],
    ['tabel-smal.pdf', 6],
    ['frans-tabellen.doc', 6],
    ['frans-tabellen.rtf', 6],
    ['frans-tabellen.odt', 6],
    ['frans-dia.pptx', 6],
    ['frans-dia.odp', 6],
    ['frans.json', 6],
    ['frans.t2k', 6],
    ['frans.wrts', 6],
    ['frans-utf16.txt', 3],
    ['frans-pijlen.txt', 3],
  ];
  for (const [name, aantal] of gevallen) {
    test(`${name}: ${aantal} woorden`, async ({ page }) => {
      await kies(page, fx(name));
      await expect(page.getByRole('status').filter({ hasText: 'gelezen' })).toBeVisible();
      await verwacht(page, aantal);
    });
  }

  test('de juiste kolommen uit een PDF met smalle kolommen', async ({ page }) => {
    await kies(page, fx('tabel-smal.pdf'));
    await verwacht(page, 6);
    await expect(page.getByText('les grands-parents', { exact: true })).toBeVisible();
    await expect(page.getByText('de grootouders', { exact: true })).toBeVisible();
  });

  test('meerdere bestanden tegelijk', async ({ page }) => {
    await kies(page, [fx('frans-pijlen.txt'), fx('frans.json')]);
    await expect(page.getByText('2 bestanden gelezen')).toBeVisible();
    await page.getByLabel('Werkblad').selectOption({ label: 'frans.json' });
    await verwacht(page, 6);
  });

  for (const name of ['scan-zonder-tekst.pdf', 'alleen-plaatje.docx', 'frans.pages']) {
    test(`${name} gaat als foto naar Foto scannen`, async ({ page }) => {
      await kies(page, fx(name));
      await expect(page).toHaveURL(/#\/scannen/);
      await expect(page.locator('main img').first()).toBeVisible();
    });
  }

  test('een bestand plakken met Ctrl+V', async ({ page }) => {
    await page.goto('/#/lijsten/importeren');
    await expect(page.getByLabel('Bestand met woordjes kiezen')).toBeAttached();
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['le chien = de hond\nla maison = het huis\n'], 'woorden.txt', { type: 'text/plain' }));
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    });
    await expect(page.getByText('Tekstbestand gelezen')).toBeVisible();
    await verwacht(page, 2);
  });

  test('tekst hierheen slepen wordt geplakte tekst', async ({ page }) => {
    await page.goto('/#/lijsten/importeren');
    const zone = page.locator('label').filter({ has: page.getByLabel('Bestand met woordjes kiezen') });
    await zone.evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', 'le chien = de hond\nla maison = het huis');
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await expect(page.getByRole('tab', { name: 'Tekst plakken' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('button', { name: 'Lijst opslaan met 2 woorden' })).toBeVisible();
  });

  test('een video geeft een duidelijke uitleg', async ({ page }) => {
    await page.goto('/#/lijsten/importeren');
    await page.getByLabel('Bestand met woordjes kiezen').setInputFiles({
      name: 'filmpje.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0]),
    });
    await expect(page.getByRole('alert')).toContainText('video');
  });
});
