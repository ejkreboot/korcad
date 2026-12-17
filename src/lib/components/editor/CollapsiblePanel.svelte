<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import Icon from '$lib/components/icons/Icon.svelte';

	/**
	 * A sidebar panel that folds away.
	 *
	 * Used for the settings that are configured once per job — material and
	 * machine — so they stay reachable at the top of the sidebar without
	 * pushing the selection they are above off the screen.
	 */
	let {
		title,
		status = '',
		badge = '',
		initiallyOpen = false,
		openRequest = 0,
		children
	}: {
		title: string;
		/** A word on the panel's state, shown beside its title so it is seen while folded. */
		status?: string;
		/** A short flag after the status, such as "unsaved", that is never cut short. */
		badge?: string;
		initiallyOpen?: boolean;
		/** Each new value above zero unfolds the panel and brings it into view. */
		openRequest?: number;
		children: Snippet;
	} = $props();

	// The panel owns its open state from here on: the prop is a starting point,
	// not a binding, so a re-render never folds a panel the operator opened.
	let expanded = $state(untrack(() => initiallyOpen));
	let section = $state<HTMLElement>();

	$effect(() => {
		if (openRequest < 1) return;
		expanded = true;
		void tick().then(() => section?.scrollIntoView({ block: 'nearest' }));
	});
</script>

<section bind:this={section} class="panel collapsible" class:is-collapsed={!expanded}>
	<h2>
		<button
			class="collapse-toggle"
			type="button"
			aria-expanded={expanded}
			onclick={() => (expanded = !expanded)}
		>
			<span>{title}</span>
		</button>
		<!-- Beside the toggle rather than in it, so the toggle keeps the panel's name. -->
		{#if status}<span class="panel-status">{status}</span>{/if}
		{#if badge}<span class="panel-badge">{badge}</span>{/if}
		<Icon name="expand_more" size={18} />
	</h2>
	{#if expanded}
		<div class="panel-body">{@render children()}</div>
	{/if}
</section>

<style>
	/* The whole heading line folds the panel, its words in line with what is under them. */
	.collapsible h2 {
		position: relative;
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 20px;
		margin: 0;
	}

	.collapsible {
		padding-top: 14px;
		padding-bottom: 22px;
	}

	.is-collapsed {
		padding-bottom: 14px;
	}

	.collapsible:not(.is-collapsed) h2 {
		margin-bottom: 16px;
	}

	.collapse-toggle {
		/* The toggle takes what the status leaves, so the status is only cut short when it must be. */
		flex: 1 1 0;
		min-width: max-content;
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		color: inherit;
		text-align: left;
		cursor: pointer;
	}

	.collapse-toggle::after {
		content: '';
		position: absolute;
		inset: -14px calc(var(--gutter) * -1);
	}

	.collapse-toggle:focus-visible {
		outline: none;
	}

	.collapse-toggle:focus-visible::after {
		outline: 2px solid var(--accent);
		outline-offset: -3px;
		border-radius: 8px;
	}

	.collapsible h2 :global(.icon) {
		flex: none;
		margin-right: -3px;
		color: var(--ink-faint);
		transition: transform 160ms ease;
	}

	.collapsible h2:hover :global(.icon) {
		color: var(--ink);
	}

	.collapsible:not(.is-collapsed) h2 :global(.icon) {
		transform: rotate(180deg);
	}
</style>
