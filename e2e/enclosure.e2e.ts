import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { gotoEditor, readPackagingDraft } from './helpers.js';

/** The box an insert ships in: picking one, fitting the panel to it, and seeing it on the plan and in 3D. */

const status = (page: Page) => page.locator('.status');
const panel = (page: Page) => page.getByRole('button', { name: 'Box', exact: true });

async function pickMailer(page: Page, model = 'S-2517'): Promise<void> {
	await panel(page).click();
	await page.getByLabel('Ships in').selectOption(model);
}

test('holds an insert too big for its box, until the panel is sized to it', async ({ page }) => {
	await gotoEditor(page);
	await pickMailer(page);
	await expect(page.locator('.status.error')).toContainText('S-2517: the insert is');
	await expect(page.locator('.fault-box')).toHaveCount(1);
	await expect(page.getByRole('button', { name: 'G-code' })).toBeDisabled();

	// The problem leads back to the panel it is fixed in.
	await panel(page).click();
	await expect(page.getByLabel('Ships in')).toHaveCount(0);
	await page.locator('.status.error').click();
	await page.getByRole('region', { name: 'Problems' }).getByRole('button').first().click();
	await expect(page.getByLabel('Ships in')).toBeVisible();

	await page.getByRole('button', { name: 'Size panel to box' }).click();
	await expect(page.locator('.status.ok')).toContainText('No problems found');
	// 15 1/8 in, less 1/8 in each side and the walls' board.
	await expect(page.getByLabel(/Panel width/)).toHaveValue('14.757');
	await expect(page.getByRole('button', { name: 'G-code' })).toBeEnabled();
});

test('suggests mailers that fit, and turns one into a custom size', async ({ page }) => {
	await gotoEditor(page);
	await page.getByLabel(/Panel width/).fill('10');
	await page.getByLabel(/Panel height/).fill('8');
	await panel(page).click();
	const first = page.locator('.suggestions button').first();
	await first.click();
	await expect(first).toHaveAttribute('aria-pressed', 'true');
	await expect(status(page)).toContainText('No problems found');

	await page.getByLabel('Ships in').selectOption('custom');
	await page.getByLabel(/Inside height/).fill('1');
	await expect(page.locator('.status.error')).toContainText(
		/Custom box: the insert is .* in too tall/
	);
	await page.getByLabel('Ships in').selectOption('');
	await expect(status(page)).toContainText('No problems found');
	await expect
		.poll(
			async () =>
				((await readPackagingDraft(page))?.inserts as { enclosure: object | null }[])[0]?.enclosure
		)
		.toBeNull();
});

test('measures the panel and box on the plan and in the SVG, unless turned off', async ({
	page
}) => {
	await gotoEditor(page);
	const measurements = page.locator('.dimension-text');
	await expect(measurements).toHaveText(['18 in', '18 in']);
	await pickMailer(page);
	await expect(measurements).toHaveText(['18 in', '18 in', '15.125 in', '11.125 in']);
	await expect(page.locator('.guide-name')).toHaveText('S-2517 inside, 4 in high');

	const exported = async () => {
		const file = page.waitForEvent('download');
		await page.getByRole('button', { name: 'SVG', exact: true }).click();
		return readFile((await (await file).path())!, 'utf8');
	};
	expect(await exported()).toContain('15.125 in');
	const toggle = page.getByRole('button', { name: 'Dimensions' });
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	await expect(measurements).toHaveCount(0);
	expect(await exported()).not.toContain('dimensions');
});

test('shows the box in 3D, open, closed, and hidden', async ({ page }) => {
	await gotoEditor(page);
	await page.getByRole('button', { name: '3D', exact: true }).click();
	await expect(page.locator('.viewer-loading')).toHaveCount(0);
	const lid = page.getByRole('button', { name: 'Open box' });
	// Its controls come with it.
	await expect(lid).toHaveCount(0);

	await pickMailer(page);
	await page.getByRole('button', { name: 'Size panel to box' }).click();
	const canvas = page.locator('.assembly-viewer canvas');
	const picture = async () => (await canvas.screenshot()).toString('base64');
	await expect(lid).toHaveAttribute('aria-pressed', 'true');
	const open = await picture();
	await lid.click();
	const closed = await picture();
	expect(closed).not.toBe(open);
	await page.getByRole('button', { name: 'See through' }).click();
	await page.locator('.viewer-controls').getByLabel('Box').selectOption('0');
	expect(await picture()).not.toBe(closed);
});

test('keeps the 3D controls inside a phone viewport when there is a box', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 820 });
	await gotoEditor(page);
	await pickMailer(page);
	await page.getByRole('button', { name: '3D', exact: true }).click();
	await expect(page.locator('.viewer-loading')).toHaveCount(0);
	const canvas = (await page.locator('.assembly-viewer canvas').boundingBox())!;
	const controls = (await page.locator('.viewer-controls').boundingBox())!;
	expect(controls.x).toBeGreaterThanOrEqual(canvas.x);
	expect(controls.x + controls.width).toBeLessThanOrEqual(canvas.x + canvas.width + 1);
	expect(controls.height).toBeLessThan(canvas.height / 3);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
