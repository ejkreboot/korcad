<script lang="ts">
	import Icon from '$lib/components/icons/Icon.svelte';
	import { workspaceUi } from '$lib/components/workspaces/index.js';
	import type { WorkspaceId } from '$lib/core/design/workspace.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';

	/** A project begun from what it is for, by whichever workspace offers that. */
	let {
		editor,
		workspace,
		welcome,
		onClose,
		onOpenFile
	}: {
		editor: EditorState;
		/** The workspace whose starter to show; `null` keeps the dialog shut. */
		workspace: WorkspaceId | null;
		/** Shown unasked on a first visit, so it says what KorCad is and how to get past it. */
		welcome: boolean;
		onClose: () => void;
		onOpenFile: () => void;
	} = $props();

	let dialog = $state<HTMLDialogElement>();
	const starter = $derived(workspace ? workspaceUi(workspace).starter : undefined);

	$effect(() => {
		if (!dialog) return;
		if (starter && !dialog.open) {
			dialog.showModal();
			// Otherwise the browser focuses the first button, which is Close, and rings it.
			dialog.focus();
		} else if (!starter && dialog.open) dialog.close();
	});
</script>

<dialog
	bind:this={dialog}
	tabindex="-1"
	class="sheet-dialog"
	aria-labelledby="start-title"
	onclose={onClose}
>
	{#if starter}
		<header>
			<div>
				<h2 id="start-title">{welcome ? 'Welcome to KorCad' : starter.label}</h2>
				<p>
					{welcome
						? 'Start from what you are packing, and KorCad works out the rest.'
						: starter.description}
				</p>
			</div>
			<button class="button icon" aria-label="Close" title="Close" onclick={onClose}>
				<Icon name="close" size={18} />
			</button>
		</header>
		<starter.Form {editor} onDone={onClose} />
		{#if welcome}
			<footer>
				Or
				<button class="link" onclick={onClose}>start with an empty sheet</button>,
				<button
					class="link"
					onclick={() => {
						onClose();
						onOpenFile();
					}}>open a design file</button
				>.
			</footer>
		{/if}
	{/if}
</dialog>

<style>
	header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
		margin-bottom: 24px;
	}

	h2 {
		margin: 0;
		font-size: 20px;
		font-weight: 600;
		letter-spacing: -0.015em;
	}

	header p {
		margin: 4px 0 0;
		color: var(--ink-soft);
		font-size: 13px;
	}

	footer {
		margin-top: 22px;
		padding-top: 16px;
		border-top: 1px solid var(--line);
		color: var(--ink-soft);
		font-size: 13px;
	}
</style>
