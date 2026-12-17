<script lang="ts">
	import type { Diagnostic } from '$lib/core/design/diagnostics.js';

	/**
	 * Why the design cannot be cut: the first reason at a glance, and every one
	 * of them in a list that opens above it. Picking one goes to where it is put
	 * right, and leaves the list open so that the rest can be worked through.
	 */
	let {
		diagnostics,
		onReveal
	}: {
		diagnostics: readonly Diagnostic[];
		onReveal: (diagnostic: Diagnostic) => void;
	} = $props();

	let open = $state(false);
	let toggle = $state<HTMLButtonElement>();
	const more = $derived(diagnostics.length - 1);

	function dismiss(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || !open) return;
		open = false;
		toggle?.focus();
	}
</script>

<svelte:window onkeydown={dismiss} />

<button
	bind:this={toggle}
	class="status error problem-toggle"
	type="button"
	aria-expanded={open}
	aria-controls="problem-list"
	title={open ? 'Hide the list of problems' : 'List every problem'}
	onclick={() => (open = !open)}
>
	{diagnostics[0]?.message}{more > 0 ? ` (+${more} more)` : ''}
</button>

{#if open}
	<section class="problems" id="problem-list" aria-label="Problems">
		<h2>{diagnostics.length} {diagnostics.length === 1 ? 'problem' : 'problems'} to fix</h2>
		<ul>
			{#each diagnostics as diagnostic, index (index)}
				<li>
					<button type="button" onclick={() => onReveal(diagnostic)}>{diagnostic.message}</button>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	.problem-toggle {
		border: 0;
		text-align: left;
		cursor: pointer;
	}

	.problem-toggle:hover {
		filter: brightness(0.96);
	}

	/* Hung from the footer rather than the button, which may wrap to the left edge of a phone. */
	.problems {
		position: absolute;
		right: 14px;
		bottom: calc(100% + 8px);
		z-index: 15;
		width: min(440px, calc(100% - 28px));
		max-height: min(320px, 45vh);
		padding: 10px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: var(--surface);
		box-shadow: 0 12px 28px rgb(31 52 54 / 0.18);
		overflow-y: auto;
	}

	h2 {
		margin: 2px 6px 8px;
		font-size: 12px;
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li button {
		width: 100%;
		min-height: 32px;
		padding: 7px 8px;
		border: 0;
		border-radius: 4px;
		background: none;
		color: var(--error-ink);
		font-size: 12px;
		line-height: 1.4;
		text-align: left;
		cursor: pointer;
	}

	li button:hover {
		background: var(--error-bg);
	}
</style>
