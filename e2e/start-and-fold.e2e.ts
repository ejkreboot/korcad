import { expect, test, type Page } from '@playwright/test';
import { gotoEditor, readDraft, readPackagingDraft, togglePanel } from './helpers.js';

/** Beginning from a product, seeing the design flat and folded together, and making parts from templates. */

const viewer = (page: Page) => page.locator('.assembly-viewer canvas');
const picture = async (page: Page) => (await viewer(page).screenshot()).toString('base64');

test('welcomes a first visit with a product to pack, and makes a design that can be cut', async ({
	page
}) => {
	await page.goto('/');
	const welcome = page.getByRole('dialog', { name: 'Welcome to KorCad' });
	await expect(welcome).toBeVisible();

	await welcome.getByLabel('Product', { exact: true }).fill('Candle');
	await welcome.getByLabel(/^Length/).fill('3');
	await welcome.getByLabel(/^Width/).fill('3');
	await welcome.getByLabel(/^Height/).fill('3.5');
	await welcome.getByLabel('How many').fill('4');
	// The smallest box that fits is taken unless another is picked.
	const boxes = welcome.getByRole('radio');
	await expect(boxes.first()).toBeChecked();
	await boxes.nth(1).check({ force: true });
	await welcome.getByRole('button', { name: 'Create design' }).click();

	await expect(welcome).toBeHidden();
	await expect(page.locator('.status.ok')).toContainText('No problems found');
	await expect(page.getByLabel('Project name')).toHaveValue('Candle');
	const packaging = (await readPackagingDraft(page))!;
	expect(packaging.pockets).toHaveLength(4);
	expect(packaging.products).toMatchObject([{ name: 'Candle' }]);
	expect(packaging.enclosure).not.toBeNull();

	// Once is enough.
	await page.reload();
	await expect(page.getByLabel(/Deck width/)).toBeVisible();
	await expect(welcome).toHaveCount(0);
});

test('can be got past, and asked for again from the File menu', async ({ page }) => {
	await page.goto('/');
	await page.getByRole('button', { name: 'start with a blank deck' }).click();
	await expect(page.getByLabel(/Deck width/)).toHaveValue('18');
	await page.getByRole('button', { name: 'File', exact: true }).click();
	await page.getByRole('menuitem', { name: /Pack a product/ }).click();
	const dialog = page.getByRole('dialog', { name: 'Pack a product' });
	await dialog.getByLabel('How many').fill('0');
	await expect(dialog).toContainText('Enter a whole number of products');
	await expect(dialog.getByRole('button', { name: 'Create design' })).toBeDisabled();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(page.getByLabel(/Deck width/)).toHaveValue('18');
});

test('shows the sheet and the assembly side by side, and folds it up and down', async ({
	page
}) => {
	await gotoEditor(page);
	await page.getByRole('button', { name: 'Split', exact: true }).click();
	await expect(page.locator('svg.drawing')).toBeVisible();
	await expect(page.locator('.viewer-loading')).toHaveCount(0);
	const [flat, made] = [
		(await page.locator('svg.drawing').boundingBox())!,
		(await viewer(page).boundingBox())!
	];
	expect(made.x).toBeGreaterThanOrEqual(flat.x + flat.width - 1);

	// Drawing on one is seen in the other.
	const before = await picture(page);
	await page.getByRole('button', { name: 'Cutout' }).click();
	await page.getByRole('menuitem', { name: /Product opening/ }).click();
	const middle = { x: flat.x + flat.width / 2, y: flat.y + flat.height / 2 };
	await page.mouse.move(middle.x - 50, middle.y - 40);
	await page.mouse.down();
	await page.mouse.move(middle.x + 50, middle.y + 40, { steps: 8 });
	await page.mouse.up();
	await expect(page.getByRole('heading', { name: 'Pocket 1' })).toBeVisible();
	const cut = await picture(page);
	expect(cut).not.toBe(before);

	await page.getByRole('slider', { name: 'Folded' }).fill('0.4');
	expect(await picture(page)).not.toBe(cut);
});

test('adds a box from a template, resizes it, and cuts it with the rest', async ({ page }) => {
	await gotoEditor(page);
	await page.getByRole('button', { name: 'Template' }).click();
	await page.getByRole('menuitem', { name: /Mailer with tuck lid/ }).click();
	await expect(page.getByRole('heading', { name: 'Mailer with tuck lid' })).toBeVisible();
	// The deck fills its own sheet, so the mailer is given another.
	await expect(page.getByRole('tab', { name: 'Parts 1' })).toHaveAttribute('aria-selected', 'true');
	await page.getByLabel('Inside length (in)').fill('6');
	await page.getByLabel('Inside width (in)').fill('4');
	await page.getByLabel('Inside height (in)').fill('1.5');
	await expect(page.locator('.status.ok')).toContainText('No problems found');

	await page.getByLabel('Inside length (in)').fill('40');
	await expect(page.locator('.status.error')).toContainText('flat pattern does not fit its sheet');
	await expect(page.locator('.fault-box')).toHaveCount(1);
	await page.getByRole('button', { name: 'Undo' }).click();
	await expect(page.locator('.status.error')).toHaveCount(0);

	await page.getByRole('button', { name: 'Delete', exact: true }).click();
	await expect.poll(async () => (await readPackagingDraft(page))?.parts).toEqual([]);
});

test('opens a template from a file, and says what is wrong with a bad one', async ({ page }) => {
	await gotoEditor(page);
	const open = async (template: object) => {
		const chooser = page.waitForEvent('filechooser');
		await page.getByRole('button', { name: 'Template' }).click();
		await page.getByRole('menuitem', { name: /Open template/ }).click();
		await (
			await chooser
		).setFiles({
			name: 'stand.korcad-template.json',
			mimeType: 'application/json',
			buffer: Buffer.from(JSON.stringify({ format: 'korcad-template', version: 1, template }))
		});
	};
	const stand = {
		id: 'stand',
		name: 'Phone stand',
		category: 'insert',
		parameters: [{ key: 'L', label: 'Length', value: 80 }],
		panel: { id: 'base', width: 'L', height: 60, flaps: [{ id: 'lip', on: 'top', depth: 15 }] }
	};
	await open({ ...stand, panel: { ...stand.panel, width: 'Q' } });
	await expect(page.locator('.status.error')).toContainText('names Q');
	await open(stand);
	await expect(page.getByRole('heading', { name: 'Phone stand' })).toBeVisible();
	await expect(page.locator('.status.error')).toHaveCount(0);
});

test('takes a sheet of another size, and draws it whole', async ({ page }) => {
	await gotoEditor(page);
	await togglePanel(page, 'Material');
	await page.getByLabel('Sheet width (in)').fill('48');
	await page.getByLabel('Sheet width (in)').blur();
	await expect
		.poll(async () => (await readDraft(page))?.stock)
		.toMatchObject({ sheetWidth: 48 * 25.4 });
	const outline = (await page.locator('.sheet-outline').boundingBox())!;
	const canvas = (await page.locator('svg.drawing').boundingBox())!;
	expect(outline.width / outline.height).toBeCloseTo(2, 1);
	expect(outline.x).toBeGreaterThanOrEqual(canvas.x);
	expect(outline.x + outline.width).toBeLessThanOrEqual(canvas.x + canvas.width);
	await expect(page.locator('.zoom-readout')).toHaveText('100%');
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('shows the drawing before the settings, and zooms with two fingers', async ({ page }) => {
		await gotoEditor(page);
		const drawing = (await page.locator('svg.drawing').boundingBox())!;
		expect(drawing.y).toBeLessThan(220);
		expect((await page.getByLabel(/Deck width/).boundingBox())!.y).toBeGreaterThan(drawing.y);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
			true
		);

		const at = { x: drawing.x + drawing.width / 2, y: drawing.y + drawing.height / 2 };
		const client = await page.context().newCDPSession(page);
		const fingers = (spread: number) => [
			{ x: at.x - spread, y: at.y, id: 1 },
			{ x: at.x + spread, y: at.y, id: 2 }
		];
		await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(30) });
		for (const spread of [40, 55, 70, 90]) {
			await client.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: fingers(spread)
			});
		}
		await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		const zoom = Number((await page.locator('.zoom-readout').textContent())!.replace('%', ''));
		expect(zoom).toBeGreaterThan(200);
		// Two fingers move the view, and nothing in it.
		await expect(page.getByLabel(/Deck width/)).toHaveValue('18');
	});
});
