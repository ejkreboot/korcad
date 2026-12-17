import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { gotoEditor, readDraft, readPackagingDraft, togglePanel } from './helpers.js';

/** Stickers, logos, and print: on the plan, on the box, in 3D, and in files. */

const LOGO = {
	name: 'acme.svg',
	mimeType: 'image/svg+xml',
	buffer: Buffer.from(
		'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="#c2452f"/><circle cx="50" cy="50" r="30" fill="#17293b"/></svg>'
	)
};
type Graphic = { name: string; x: number; y: number; w: number; h: number; surface: object };
const graphics = async (page: Page) =>
	((await readPackagingDraft(page))?.graphics ?? []) as Graphic[];
const drawnArt = (page: Page) => page.locator('.sheet-artwork image');

/** Adds a logo to the sheet from the tool beside it. */
async function addLogo(page: Page): Promise<void> {
	const chooser = page.waitForEvent('filechooser');
	await page.getByRole('button', { name: 'Graphic', exact: true }).click();
	await page.getByRole('menuitem', { name: /Logo or picture/ }).click();
	await (await chooser).setFiles(LOGO);
	await expect(page.getByRole('heading', { name: 'acme' })).toBeVisible();
	await expect(drawnArt(page)).toHaveCount(1);
}

async function save(page: Page, button: string): Promise<string> {
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: button, exact: true }).click();
	return readFileSync((await (await download).path())!, 'utf8');
}

test('a logo is dragged about the plan as one step, and changes no program', async ({ page }) => {
	await gotoEditor(page);
	const program = await save(page, 'G-code');
	await addLogo(page);

	const box = (await page.locator('[data-graphic]:not([data-graphic-scale])').boundingBox())!;
	const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	await page.mouse.move(middle.x, middle.y);
	await page.mouse.down();
	await page.mouse.move(middle.x + 60, middle.y - 90, { steps: 8 });
	await page.mouse.up();
	await expect.poll(async () => (await graphics(page))[0]!.x).toBeGreaterThan(10);
	expect((await graphics(page))[0]!.y).toBeGreaterThan(10);

	// A corner scales it about its middle, in proportion.
	const before = (await graphics(page))[0]!;
	const corner = (await page.locator('[data-graphic-scale]').nth(2).boundingBox())!;
	await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
	await page.mouse.down();
	await page.mouse.move(corner.x - 25, corner.y + 20, { steps: 6 });
	await page.mouse.up();
	await expect.poll(async () => (await graphics(page))[0]!.w).toBeLessThan(before.w);
	const after = (await graphics(page))[0]!;
	expect(after.w / after.h).toBeCloseTo(2, 2);
	expect(after.x).toBeCloseTo(before.x, 3);

	expect(await save(page, 'G-code')).toBe(program);
	await page.getByRole('button', { name: 'Undo' }).click();
	await page.getByRole('button', { name: 'Undo' }).click();
	await expect.poll(async () => (await graphics(page))[0]!.x).toBe(0);
});

test('a picture survives a reload, and goes in the design file rather than the draft', async ({
	page,
	browser
}) => {
	await gotoEditor(page);
	await addLogo(page);
	await expect.poll(async () => (await graphics(page)).length).toBe(1);
	expect(JSON.stringify(await readDraft(page))).not.toContain('data:image');
	await page.reload();
	await expect(drawnArt(page)).toHaveCount(1);

	await page.getByRole('button', { name: 'File', exact: true }).click();
	const download = page.waitForEvent('download');
	await page.getByRole('menuitem', { name: /Save design file/ }).click();
	const path = (await (await download).path())!;
	expect(readFileSync(path, 'utf8')).toContain('data:image/svg+xml;base64,');
	expect(await save(page, 'SVG')).toContain('<g id="artwork"');

	// Another browser has never seen the picture.
	const other = await (await browser.newContext()).newPage();
	await gotoEditor(other);
	const chooser = other.waitForEvent('filechooser');
	await other.getByRole('button', { name: 'File', exact: true }).click();
	await other.getByRole('menuitem', { name: /Open design file/ }).click();
	await (
		await chooser
	).setFiles({
		name: 'mug.korcad.json',
		mimeType: 'application/json',
		buffer: readFileSync(path)
	});
	await expect(drawnArt(other)).toHaveCount(1);
	await other.context().close();
});

test('branding goes on the lid of the box, is placed on a view of it, and shows in 3D', async ({
	page
}) => {
	await gotoEditor(page);
	await page.getByLabel('Panel width').fill('10');
	await page.getByLabel('Panel height').fill('8');
	await togglePanel(page, 'Box');
	await page.locator('.suggestions button').first().click();
	await page.getByRole('button', { name: '3D', exact: true }).click();
	await expect(page.locator('.viewer-loading')).toHaveCount(0);
	await page.getByRole('button', { name: 'Open box' }).click();
	const picture = async () =>
		(await page.locator('.assembly-viewer canvas').screenshot()).toString('base64');
	const plain = await picture();

	await togglePanel(page, 'Graphics');
	await page.locator('.add').getByRole('button', { name: 'Sticker' }).click();
	await expect(page.getByRole('combobox', { name: /^On/ })).toHaveValue(/:lid$/);
	await expect.poll(picture).not.toBe(plain);
	const centred = await picture();

	// Dragged on the little view of the lid, it moves on the box.
	await page.locator('.art').scrollIntoViewIfNeeded();
	const art = (await page.locator('.art').boundingBox())!;
	await page.mouse.move(art.x + art.width / 2, art.y + art.height / 2);
	await page.mouse.down();
	await page.mouse.move(art.x + art.width / 2 + 50, art.y + art.height / 2, { steps: 6 });
	await page.mouse.up();
	await expect.poll(async () => (await graphics(page))[0]!.x).toBeGreaterThan(10);
	await expect.poll(picture).not.toBe(centred);
	await page.getByRole('button', { name: 'Undo' }).click();
	await expect.poll(async () => (await graphics(page))[0]!.x).toBe(0);

	await page.getByRole('textbox', { name: 'Words' }).fill('Fragile');
	await page.getByRole('combobox', { name: /^On/ }).selectOption({ label: 'Front' });
	await expect
		.poll(async () => (await graphics(page))[0]!.surface)
		.toMatchObject({ face: 'front' });
	await expect(page.locator('.status.ok')).toContainText('No problems found');
	await page.getByRole('button', { name: 'Delete', exact: true }).click();
	await expect.poll(async () => (await graphics(page)).length).toBe(0);
});

test('print covers the whole board, and what is not a picture is refused', async ({ page }) => {
	await gotoEditor(page);
	await page.getByRole('button', { name: 'Graphic', exact: true }).click();
	await page.getByRole('menuitem', { name: /All-over print/ }).click();
	// On the panel, its four walls, and their flanges.
	await expect(page.locator('.sheet-artwork g[fill^="url"] polygon')).toHaveCount(9);
	await page.getByRole('combobox', { name: /^Pattern/ }).selectOption('stripes');
	await expect(page.locator('.status.ok')).toContainText('No problems found');

	await togglePanel(page, 'Graphics');
	await page
		.locator('.add')
		.locator('xpath=..')
		.getByLabel('Picture file')
		.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
	await expect(page.getByRole('alert')).toContainText('notes.txt is not a PNG');
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('a graphic is added and placed without the page growing sideways', async ({ page }) => {
		await gotoEditor(page);
		await addLogo(page);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
			true
		);
	});
});
