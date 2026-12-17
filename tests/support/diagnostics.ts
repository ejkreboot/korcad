import type { Diagnostic } from '$lib/core/design/diagnostics.js';

/** What the diagnostics say, for tests that are not about where they point. */
export const messages = (diagnostics: readonly Diagnostic[]): string[] =>
	diagnostics.map((diagnostic) => diagnostic.message);
