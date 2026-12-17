import type { Selection } from './workspace.js';

/** A sidebar panel whose settings a diagnostic can be about. */
export type SettingsPanel = 'material' | 'tool' | 'surface';

/** Where the operator goes to fix a diagnostic. */
export type DiagnosticTarget =
	| {
			readonly at: 'sheet';
			readonly sheetId: string;
			/** The parts at fault, the one to select first. Empty when the sheet itself is. */
			readonly parts: readonly Selection[];
	  }
	| {
			readonly at: 'panel';
			readonly panel: SettingsPanel;
			/** A sheet whose settings the panel must show, or `null` when any will do. */
			readonly sheetId: string | null;
	  };

/** One reason a design cannot be cut, in words, and where to put it right. */
export type Diagnostic = {
	readonly message: string;
	readonly target: DiagnosticTarget;
};

export const onSheet = (sheetId: string, ...parts: readonly Selection[]): DiagnosticTarget => ({
	at: 'sheet',
	sheetId,
	parts
});

export const inPanel = (panel: SettingsPanel, sheetId: string | null = null): DiagnosticTarget => ({
	at: 'panel',
	panel,
	sheetId
});

/** The diagnostics without repeats: the same words about the same place are said once. */
export function distinctDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
	const seen = new Set<string>();
	return diagnostics.filter((diagnostic) => {
		const key = JSON.stringify(diagnostic);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}
