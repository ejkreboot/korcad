import { expect, test, type Page } from '@playwright/test';
import { DRAFT_KEY, gotoEditor, readDraft } from './helpers.js';

/**
 * Finding and fixing what stops a design being cut, taking steps back from the
 * keyboard, and keeping the work: the project's name, and a draft that fails.
 */

async function drawOpening(
	page: Page,
	from: { x: number; y: number },
	to: { x: number; y: number }
): Promise<void> {
	await page.getByRole('button', { name: /^Cutout/ }).click();
	await page.getByRole('menuitem', { name: /Product opening/ }).click();
	const box = (await page.locator('svg.drawing').boundingBox())!;
	await page.mouse.move(box.x + from.x, box.y + from.y);
	await page.mouse.down();
	await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 12 });
	await page.mouse.up();
}

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const problems = (page: Page) => page.getByRole('region', { name: 'Problems' });

test('lists every problem, marks the parts, and selects the one picked', async ({ page }) => {
	await gotoEditor(page);
	await drawOpening(page, { x: 300, y: 250 }, { x: 380, y: 330 });
	await expect(page.locator('.fault-box')).toHaveCount(0);
	await drawOpening(page, { x: 340, y: 290 }, { x: 420, y: 370 });
	await expect(page.locator('.fault-box')).toHaveCount(2);

	// A second, unrelated problem that lives in a settings panel.
	await page.getByRole('button', { name: 'Tool', exact: true }).click();
	await page.getByLabel(/Safe Z/).fill('0');
	await page.getByRole('button', { name: 'Tool', exact: true }).click();

	await page.locator('.status.error').click();
	await expect(problems(page).getByRole('button')).toHaveCount(2);

	await problems(page).getByRole('button', { name: 'Pocket 1 overlaps Pocket 2' }).click();
	await expect(heading(page, 'Pocket 2')).toBeVisible();
	await problems(page)
		.getByRole('button', { name: /safe Z must be positive/ })
		.click();
	await expect(page.getByLabel(/Safe Z/)).toBeVisible();

	// Asking again opens a panel folded since.
	await page.getByRole('button', { name: 'Tool', exact: true }).click();
	await problems(page)
		.getByRole('button', { name: /safe Z must be positive/ })
		.click();
	await page.getByLabel(/Safe Z/).fill('0.118');
	await expect(problems(page).getByRole('button')).toHaveCount(1);

	await page.keyboard.press('Escape');
	await expect(problems(page)).toHaveCount(0);
});

test('follows a problem back from 3D to the sheet it is on', async ({ page }) => {
	await gotoEditor(page);
	await drawOpening(page, { x: 300, y: 250 }, { x: 380, y: 330 });
	await drawOpening(page, { x: 340, y: 290 }, { x: 420, y: 370 });
	await page.getByRole('button', { name: '3D', exact: true }).click();
	await page.locator('.status.error').click();
	await problems(page).getByRole('button').click();
	await expect(page.locator('svg.drawing')).toBeVisible();
	await expect(heading(page, 'Pocket 2')).toBeVisible();
});

test('undoes and redoes from the keyboard, but not from inside a text field', async ({ page }) => {
	await gotoEditor(page);
	await drawOpening(page, { x: 300, y: 250 }, { x: 380, y: 330 });
	const labels = page.locator('svg.drawing').getByText('Pocket 1');
	await expect(labels).toHaveCount(1);

	await page.keyboard.press('ControlOrMeta+z');
	await expect(labels).toHaveCount(0);
	await page.keyboard.press('ControlOrMeta+Shift+z');
	await expect(labels).toHaveCount(1);

	// An empty field has nothing of its own to undo, and must not reach past itself.
	await page.getByLabel('Project name').click();
	await page.keyboard.press('ControlOrMeta+z');
	await expect(labels).toHaveCount(1);
});

test('takes back an outline’s last corner before any finished step', async ({ page }) => {
	await gotoEditor(page);
	await page.getByRole('button', { name: /^Workspace:/ }).click();
	await page.getByRole('menuitemradio', { name: /Flat Parts/ }).click();
	await page.getByRole('button', { name: 'Part', exact: true }).click();
	await page.getByRole('menuitem', { name: /Freeform outline/ }).click();
	const box = (await page.locator('svg.drawing').boundingBox())!;
	await page.mouse.click(box.x + 320, box.y + 250);
	await page.mouse.click(box.x + 420, box.y + 250);
	await expect(page.locator('.outline-vertex')).toHaveCount(2);
	await page.keyboard.press('ControlOrMeta+z');
	await expect(page.locator('.outline-vertex')).toHaveCount(1);
});

test('names the project, and its files after it', async ({ page }) => {
	await gotoEditor(page);
	const name = page.getByLabel('Project name');
	await name.fill('Mug box');
	await name.press('Enter');
	await expect.poll(async () => (await readDraft(page))?.name).toBe('Mug box');

	const program = page.waitForEvent('download');
	await page.getByRole('button', { name: 'G-code' }).click();
	expect((await program).suggestedFilename()).toBe('mug-box-deck.nc');

	const design = page.waitForEvent('download');
	await page.getByRole('button', { name: 'File', exact: true }).click();
	await page.getByRole('menuitem', { name: /Save design file/ }).click();
	expect((await design).suggestedFilename()).toBe('mug-box.korcad.json');

	// The whole name is one step.
	await page.keyboard.press('ControlOrMeta+z');
	await expect(name).toHaveValue('');
});

test('says so when the browser cannot keep the draft, and stops once it can', async ({ page }) => {
	await gotoEditor(page);
	await expect(page.getByRole('alert')).toHaveCount(0);
	await page.evaluate((key) => {
		const keep = Storage.prototype.setItem;
		Storage.prototype.setItem = function (name: string, value: string) {
			if (name === key && !('storageFreed' in window)) {
				throw new DOMException('full', 'QuotaExceededError');
			}
			keep.call(this, name, value);
		};
	}, DRAFT_KEY);

	await page.getByLabel(/Deck width/).fill('17');
	await expect(page.getByRole('alert')).toContainText("can't keep a draft");
	const saved = page.waitForEvent('download');
	await page.getByRole('alert').getByRole('button', { name: 'Save design file' }).click();
	await saved;

	await page.evaluate(() => Object.assign(window, { storageFreed: true }));
	await page.getByLabel(/Deck width/).fill('16');
	await expect(page.getByRole('alert')).toHaveCount(0);
});
