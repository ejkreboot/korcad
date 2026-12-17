/** A keyboard command of the whole editor, whichever view it shows. */
export type Shortcut = 'undo' | 'redo';

type KeyPress = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>;

/**
 * The command a key press asks for, or `null`. Either modifier works on every
 * platform, so nothing has to guess which one this is.
 */
export function shortcutFor(event: KeyPress): Shortcut | null {
	if (event.altKey || !(event.metaKey || event.ctrlKey)) return null;
	const key = event.key.toLowerCase();
	if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
	if (key === 'y' && !event.shiftKey) return 'redo';
	return null;
}

/** Input types with no text to edit, where the browser has no undo of its own. */
const TEXTLESS = new Set(['checkbox', 'radio', 'range', 'button', 'file', 'color']);

/**
 * Whether the press lands in a text field, which keeps its own undo. Taking
 * back what was typed there changes the design as typing it did.
 */
export function editsText(target: EventTarget | null): boolean {
	if (!(target instanceof Element)) return false;
	const field = target.closest('input, textarea, [contenteditable]');
	return field !== null && !TEXTLESS.has(field.getAttribute('type') ?? '');
}
