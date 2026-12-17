import { describe, expect, it } from 'vitest';
import { shortcutFor } from '$lib/editor/shortcuts.js';
import { createEditorState } from '$lib/editor/state.svelte.js';
import { boundsVisible, fitView, viewForBounds } from '$lib/editor/viewport.js';

const press = (key: string, held: Partial<Parameters<typeof shortcutFor>[0]> = {}) =>
	shortcutFor({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...held });

describe('keyboard shortcuts', () => {
	it('undo and redo with either platform’s modifier', () => {
		for (const held of [{ metaKey: true }, { ctrlKey: true }]) {
			expect(press('z', held)).toBe('undo');
			// With Shift held the key reports as a capital.
			expect(press('Z', { ...held, shiftKey: true })).toBe('redo');
			expect(press('y', held)).toBe('redo');
		}
	});

	it('leave other presses alone', () => {
		expect(press('z')).toBeNull();
		expect(press('z', { metaKey: true, altKey: true })).toBeNull();
		expect(press('s', { metaKey: true })).toBeNull();
	});
});

describe('undo in the middle of a gesture', () => {
	it('waits for the gesture to become a step', () => {
		const editor = createEditorState();
		editor.renameProject('First');
		editor.preview((design) => ({ ...design, name: 'Dragging' }));
		editor.undo();
		expect(editor.design.name).toBe('Dragging');
		editor.commit();
		editor.undo();
		expect(editor.design.name).toBe('First');
		editor.redo();
		expect(editor.design.name).toBe('Dragging');
	});
});

describe('whether bounds are on screen', () => {
	const box = { width: 800, height: 800 };
	const corner = { left: 10, right: 60, bottom: 10, top: 60 };

	it('reads stock y upward against a view whose y runs down', () => {
		expect(boundsVisible(fitView(), box, corner)).toBe(true);
		expect(boundsVisible(viewForBounds(corner), box, corner)).toBe(true);
		const opposite = viewForBounds({ left: 10, right: 60, bottom: 500, top: 550 });
		expect(boundsVisible(opposite, box, corner)).toBe(false);
	});
});
