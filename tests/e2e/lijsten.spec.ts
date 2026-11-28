import { expect, test, type Page } from '@playwright/test';

async function maakFransLijst(page: Page) {
  await page.goto('/#/lijsten/nieuw');
  await page.getByLabel('Titel', { exact: true }).fill('Unité 3');
  await page.getByLabel('Taal links').selectOption('fr');
  await page.getByLabel('Taal rechts').selectOption('nl');
  await page.getByLabel('Boek', { exact: true }).fill('Testboek Frans');
  await page.getByLabel('Leerjaar').selectOption('4');
  await page.getByLabel('Niveau').selectOption('vwo');
  await page.getByLabel('Hoofdstuk').fill('3');

  // Woord 1 typen, met Enter naar rechts en Enter naar een nieuwe rij.
  const links1 = page.getByLabel('Woord 1, Frans');
  await links1.fill('maison');
  await links1.press('Enter');
  await expect(page.getByLabel('Woord 1, Nederlands')).toBeFocused();
  await page.getByLabel('Woord 1, Nederlands').fill('huis; woning');

  // Speciale tekens-balk: é invoegen.
  await page.getByLabel('Woord 2, Frans').fill('l');
  await page.getByLabel('Woord 2, Frans').press('End');
  await page.getByLabel('Woord 2, Frans').pressSequentially("'");
  await page.getByLabel('Woord 2, Frans').pressSequentially('');
  await page.getByRole('toolbar', { name: 'Speciale tekens Frans' }).getByRole('button', { name: 'é', exact: true }).click();
  await page.getByLabel('Woord 2, Frans').pressSequentially('cole');
  await expect(page.getByLabel('Woord 2, Frans')).toHaveValue("l'école");
  await page.getByLabel('Woord 2, Nederlands').fill('school');

  // Extra velden: lidwoord.
  await page.getByRole('button', { name: /Meer velden/ }).first().click();
  await page.getByLabel('Lidwoord of geslacht (bij links)').fill('la');

  await page.getByRole('button', { name: 'Lijst opslaan' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Unité 3');
}

test('een lijst Frans–Nederlands maken; na herladen is hij er nog', async ({ page }) => {
  await maakFransLijst(page);
  await expect(page.getByText('la maison')).toBeVisible();
  await expect(page.getByText("l'école")).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Unité 3');
  await expect(page.getByText('huis; woning')).toBeVisible();

  // Via Mijn lijsten → boek → hoofdstuk weer terugvinden.
  await page.goto('/#/lijsten');
  await page.getByRole('link', { name: /Testboek Frans/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Testboek Frans');
  await expect(page.getByText('4 vwo')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Hoofdstuk 3' })).toBeVisible();
  await page.getByRole('link', { name: /Unité 3/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Unité 3');
});

test('bewerken, omdraaien, verwijderen en ongedaan maken', async ({ page }) => {
  await maakFransLijst(page);
  await page.getByRole('link', { name: 'Bewerken' }).click();
  await page.getByLabel('Titel', { exact: true }).fill('Unité 3 – A');
  await page.getByRole('button', { name: 'Wijzigingen opslaan' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Unité 3 – A');

  await page.getByRole('button', { name: 'Meer acties' }).click();
  await page.getByRole('menuitem', { name: 'Links en rechts omdraaien' }).click();
  await expect(page.getByText('Nederlands – Frans')).toBeVisible();

  await page.getByRole('button', { name: 'Meer acties' }).click();
  await page.getByRole('menuitem', { name: 'Verwijderen' }).click();
  await expect(page.getByText('"Unité 3 – A" verwijderd')).toBeVisible();
  await page.getByRole('button', { name: 'Ongedaan maken' }).click();
  await page.goto('/#/lijsten');
  await expect(page.getByRole('link', { name: /Testboek Frans/ })).toBeVisible();
});

test('woorden plakken met automatische herkenning', async ({ page }) => {
  await page.goto('/#/lijsten/importeren');
  await page.getByRole('tab', { name: 'Tekst plakken' }).click();
  await page.getByLabel(/Plak hier je woorden/).fill('der Hund\tde hond\ndie Katze\tde kat\nKapitel 2');
  await expect(page.getByText('2 woordparen gevonden.')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Kapitel 2' })).toBeVisible(); // overgeslagen regel
  await page.getByLabel('Titel van de nieuwe lijst').fill('Tiere');
  await page.getByLabel('Taal links').selectOption('de');
  await page.getByRole('button', { name: 'Lijst opslaan met 2 woorden' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tiere');
  await expect(page.getByText('die Katze')).toBeVisible();
});

test('een lijst delen via een link en die bij een klasgenoot openen', async ({ page, context, browser }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await maakFransLijst(page);
  await page.evaluate(() => Object.defineProperty(navigator, 'share', { value: undefined }));
  await page.getByRole('button', { name: 'Meer acties' }).click();
  await page.getByRole('menuitem', { name: 'Delen met een link' }).click();
  const link = await page.getByLabel(/Deellink/).inputValue();
  expect(link).toContain('#/delen?d=');

  // Klasgenoot: een lege browser zonder lijsten.
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto(link);
  await expect(p2.getByRole('heading', { level: 1 })).toHaveText('Unité 3');
  await p2.getByRole('button', { name: 'Opslaan in mijn lijsten' }).click();
  await expect(p2.getByText('Opgeslagen in Mijn lijsten').or(p2.getByText('Lijst opgeslagen in Mijn lijsten'))).toBeVisible();
  await expect(p2.getByText('la maison')).toBeVisible();
  await other.close();
});

test('een startlijst Zweeds opslaan', async ({ page }) => {
  await page.goto('/#/nieuwe-taal');
  await page.getByRole('button', { name: 'Zweeds' }).click();
  await page.getByRole('link', { name: /Eten en drinken/ }).click();
  await expect(page.getByText('ett bröd')).toBeVisible();
  await page.getByRole('button', { name: 'Opslaan in mijn lijsten' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zweeds: Eten en drinken');
});

test('een map maken', async ({ page }) => {
  await page.goto('/#/lijsten');
  await page.getByRole('button', { name: 'Nieuwe map' }).click();
  await page.getByLabel('Naam van de map').fill('Aardrijkskunde');
  await page.getByRole('button', { name: 'Map maken' }).click();
  await page.getByRole('link', { name: /Aardrijkskunde/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Aardrijkskunde');
});

test('plaatje bij een woord: zichtbaar in de lijst en op de flitskaart', async ({ page }) => {
  await page.goto('/#/lijsten/nieuw');
  await page.getByLabel('Titel', { exact: true }).fill('Dieren');
  await page.getByLabel('Woord 1, Frans').fill('le chat');
  await page.getByLabel('Woord 1, Nederlands').fill('de kat');
  await page.getByRole('button', { name: /Meer velden/ }).first().click();
  await page.getByLabel('Plaatje bij woord 1').setInputFiles('public/icons/icon-192.png');
  await expect(page.getByAltText('Plaatje bij le chat')).toBeVisible();
  await page.getByRole('button', { name: 'Lijst opslaan' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dieren');
  await expect(page.locator('main ul img').first()).toBeVisible();

  await page.getByRole('link', { name: /^Oefenen/ }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: /Start met 1 woord/ }).click();
  await expect(page.locator('main button img').first()).toBeVisible();
});

test('een Excel-bestand met meerdere werkbladen en units importeren', async ({ page }) => {
  const { makeXlsx } = await import('../helpers/xlsx');
  const header = ['English', 'Part of speech', 'Translation', 'Example sentence', 'Unit', 'Lesson'];
  const bytes = makeXlsx([
    { name: 'Zonder vertaling', rows: [['English', 'Example sentence', 'Unit'], ['overcome', 'He overcame it.', 'Unit 1']] },
    { name: 'Niveau 1', rows: [['TITEL'], header, ['window', 'n', 'raam', 'Open the window.', 'Unit 1', '1A'], ['door', 'n', 'deur', 'Close the door.', 'Unit 1', '1A'], ['bridge', 'n', 'brug', 'A bridge.', 'Unit 2', '2A']] },
  ]);
  await page.goto('/#/lijsten/importeren');
  await page.getByLabel('Bestand met woordjes kiezen').setInputFiles({ name: 'Woordenlijst.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(bytes) });

  // Het werkblad zonder vertalingen wordt overgeslagen; Unit 1 staat alvast aan.
  await expect(page.getByLabel('Werkblad')).toHaveValue('1');
  await expect(page.getByText('2 woordparen gevonden.')).toBeVisible();
  await expect(page.getByLabel('Taal links')).toHaveValue('en');
  await expect(page.getByLabel('Titel van de nieuwe lijst')).toHaveValue('Woordenlijst – Niveau 1 – Unit 1');
  await page.getByRole('button', { name: 'Alle units aanvinken' }).click();
  await expect(page.getByText('3 woordparen gevonden.')).toBeVisible();

  await page.getByLabel('Werkblad').selectOption('0');
  await expect(page.getByText('In dit werkblad staan geen vertalingen')).toBeVisible();
  await page.getByLabel('Werkblad').selectOption('1');
  await page.getByLabel('Unit 2').uncheck();
  await expect(page.getByText('2 woordparen gevonden.')).toBeVisible();

  await page.getByRole('button', { name: 'Lijst opslaan met 2 woorden' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Woordenlijst – Niveau 1/);
  await expect(page.getByText('raam')).toBeVisible();
});

test('een PDF importeren: talen en woorden worden vanzelf herkend', async ({ page }) => {
  await page.goto('/#/lijsten/importeren');
  await page.getByLabel('Bestand met woordjes kiezen').setInputFiles('tests/fixtures/woorden/duits-tabel.pdf');
  await expect(page.getByText('PDF gelezen')).toBeVisible();
  await expect(page.getByText('4 woordparen gevonden.')).toBeVisible();
  await expect(page.getByLabel('Taal links')).toHaveValue('de');
  await expect(page.getByLabel('Taal rechts')).toHaveValue('nl');
  await expect(page.getByText('die Straße')).toBeVisible();
});

test('een Word-document met units importeren', async ({ page }) => {
  await page.goto('/#/lijsten/importeren');
  await page.getByLabel('Bestand met woordjes kiezen').setInputFiles('tests/fixtures/woorden/engels-regels.docx');
  await expect(page.getByText('Word-document gelezen')).toBeVisible();
  await page.getByRole('button', { name: 'Alle units aanvinken' }).click();
  await expect(page.getByText('5 woordparen gevonden.')).toBeVisible();
  await page.getByRole('button', { name: 'Lijst opslaan met 5 woorden' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('engels-regels');
});

test('een foto kiezen bij importeren gaat naar Foto scannen', async ({ page }) => {
  await page.goto('/#/lijsten/importeren');
  await page.getByLabel('Bestand met woordjes kiezen').setInputFiles('public/icons/icon-512.png');
  await expect(page).toHaveURL(/#\/scannen/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('img').first()).toBeVisible();
});

test('een oud Word-bestand geeft een duidelijke uitleg', async ({ page }) => {
  await page.goto('/#/lijsten/importeren');
  await page.getByLabel('Bestand met woordjes kiezen').setInputFiles({ name: 'x.rtf', mimeType: 'application/rtf', buffer: Buffer.from('{\\rtf1 hallo}') });
  await expect(page.getByRole('alert')).toContainText('Word-document (.docx)');
});
