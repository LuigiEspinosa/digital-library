<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { ActionData, PageData } from './$types';
	import UtilityBar from '$lib/components/shell/UtilityBar.svelte';
	import AppNav from '$lib/components/shell/AppNav.svelte';
	import Footer from '$lib/components/shell/Footer.svelte';
	import Breadcrumb from '$lib/components/primitives/Breadcrumb.svelte';
	import HardRule from '$lib/components/primitives/HardRule.svelte';
	import MonoKicker from '$lib/components/primitives/MonoKicker.svelte';
	import Button from '$lib/components/primitives/Button.svelte';
	import RoundIconButton from '$lib/components/primitives/RoundIconButton.svelte';
	import {
		formatLabel,
		publicationYear,
		progressLabel,
		progressPercent,
		fileSizeLabel,
		relative
	} from '$lib/utils/editorial-format';

	// Pinned by the ROADMAP and epic Risk #4 so users read "coming", not "broken".
	const KINDLE_NOTICE = 'Kindle send is not wired yet. Coming in Epic 06.';
	const METADATA_NOTICE = 'Metadata editing is not wired yet. Coming in Epic 05.';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const library = $derived(data.library);
	const book = $derived(data.book);
	const readHref = $derived(`/libraries/${library.id}/books/${book.id}/read`);

	// A top-level tag fills the category slot — there is no `category` column and
	// none is to be added. Every segment is optional, so a book with no tags and no
	// publication date renders a bare `EPUB` with no stray separator.
	const kicker = $derived(
		[book.tags?.[0], formatLabel(book.format), publicationYear(book.published_at)]
			.filter(Boolean)
			.join(' · ')
	);

	// ---- Reading progress ----

	const progressInput = $derived({
		format: book.format,
		page_count: book.page_count,
		progress_position: data.progress.position
	});

	const label = $derived(progressLabel(progressInput));
	// null means no rail at all: EPUB stores a CFI, which carries no fraction of
	// the whole, and a rail that cannot fill is worse than none.
	const percent = $derived(progressPercent(progressInput));
	// relative() returns null for a missing or unparseable stamp — the node is
	// omitted rather than printing "Last opened null".
	const lastOpened = $derived(relative(data.progress.updated_at));

	// ---- Description ----

	// book.description is one string, not an array. A description with no blank
	// line is a single paragraph, which is correct rather than a bug.
	const paragraphs = $derived(
		(book.description ?? '')
			.split(/\n\s*\n/)
			.map((p) => p.trim())
			.filter(Boolean)
	);

	// ---- Metadata ----

	const publishedValue = $derived(publicationYear(book.published_at) ?? book.published_at);
	// A page_count of 0 is a broken extraction, not a zero-page book, so the row is
	// hidden at <= 0 rather than merely at null.
	const showPages = $derived(typeof book.page_count === 'number' && book.page_count > 0);
	const sizeValue = $derived(fileSizeLabel(book.file_size));

	function tagHref(tag: string): string {
		return `/libraries/${library.id}?tags=${encodeURIComponent(tag)}`;
	}

	// ---- Aspirational actions ----

	// One block, one message: clicking a second aspirational action REPLACES the
	// first rather than stacking a second notice. There is no toast mechanism in
	// the repo and DESIGN.md §6 bans elevation, so this is an inline block reusing
	// the C.1 error / C.3 upload treatment.
	let notice = $state<string | null>(null);

	const noticeMessage = $derived(notice ?? form?.error ?? null);
	const noticeKicker = $derived(notice ? 'Not wired' : 'Error');

	// Deleting from here is one misclick away from losing the file itself. Same
	// string as the grid, so the two screens agree.
	const confirmRemove: SubmitFunction = ({ cancel }) => {
		if (!window.confirm(`Remove “${book.title}” from the library? This deletes the file.`)) {
			cancel();
		}
	};
</script>

<svelte:head>
	<title>{book.title} · Cuatro Library</title>
</svelte:head>

<div class="detail-page">
	<UtilityBar breadcrumb={['Cuatro Library', 'Libraries', library.name]}>
		{#snippet rightSlot()}
			<span class="session-email">{data.user?.email}</span>
			{#if data.isAdmin}
				<a href="/admin/libraries">Admin</a>
			{/if}
			<form method="POST" action="/logout"><button type="submit">Sign out</button></form>
		{/snippet}
	</UtilityBar>

	<AppNav>
		{#snippet rightSlot()}
			<RoundIconButton icon="search" aria-label="Search" />
			<RoundIconButton icon="account" aria-label="Account" />
		{/snippet}
	</AppNav>

	<div class="crumb-row">
		<div class="crumb-inner">
			<Breadcrumb
				class="crumbs"
				trail={[
					{ label: 'Libraries', href: '/' },
					{ label: library.name, href: `/libraries/${library.id}` },
					{ label: book.title }
				]}
			/>
		</div>
	</div>

	<main class="feature">
		<div class="cover-stack">
			{#if book.coverUrl}
				<!-- The lead photograph, above the fold: eager, not lazy. alt is empty
				     because the <h1> beside it carries the name. -->
				<img class="cover" src={book.coverUrl} alt="" loading="eager" />
			{:else}
				<div class="cover fallback">
					<MonoKicker size="sm" tone="paper">{formatLabel(book.format)}</MonoKicker>
					<span class="fallback-title">{book.title}</span>
					{#if book.author}
						<MonoKicker size="sm" tone="paper">{book.author}</MonoKicker>
					{/if}
				</div>
			{/if}

			<div class="cta-primary">
				<Button variant="inverted" size="md" href={readHref} class="cta">Open reader</Button>
			</div>

			<div class="cta-secondary">
				<Button variant="primary" size="md" class="cta" onclick={() => (notice = KINDLE_NOTICE)}>
					Send to Kindle
				</Button>
			</div>

			<ul class="actions">
				<li>
					<!-- The file endpoint sets no Content-Disposition, so without the
					     attribute a PDF opens inline instead of downloading. -->
					<Button
						variant="tertiary"
						href="/api/books/{book.id}/file"
						download="{book.title}.{book.format}"
						class="act"
					>
						Download original
					</Button>
				</li>
				<li>
					<Button variant="tertiary" class="act" onclick={() => (notice = METADATA_NOTICE)}>
						Edit metadata
					</Button>
				</li>
				{#if data.isAdmin}
					<li>
						<!-- A sibling of the other actions, never nested inside a link. -->
						<form method="POST" action="?/delete" use:enhance={confirmRemove}>
							<Button variant="tertiary" type="submit" class="act">Remove from library</Button>
						</form>
					</li>
				{/if}
			</ul>

			{#if noticeMessage}
				<!-- role="status" (polite), not alert: this is expected, user-initiated
				     feedback. No red, no overlay, no auto-dismiss. -->
				<div class="notice" role="status">
					<MonoKicker size="sm" tone="ink">{noticeKicker}</MonoKicker>
					<p class="notice-message">{noticeMessage}</p>
				</div>
			{/if}
		</div>

		<div class="article">
			<MonoKicker size="md" tone="ink">{kicker}</MonoKicker>

			<h1 class="hero">{book.title}</h1>

			{#if book.author}
				<p class="byline">
					by <a class="byline-link" href="/libraries/{library.id}?author={encodeURIComponent(book.author)}"
						>{book.author}</a
					>
				</p>
			{/if}

			<div class="progress">
				<MonoKicker size="md" tone="ink">{label}</MonoKicker>
				{#if percent !== null}
					<span class="rail"><span class="fill" style="width: {percent}%"></span></span>
				{/if}
				{#if label !== 'Unread' && lastOpened}
					<MonoKicker size="sm" tone="caption">Last opened {lastOpened}</MonoKicker>
				{/if}
			</div>

			{#if paragraphs.length > 0}
				<div class="rule-top"><HardRule weight="bracket" /></div>
				<div class="desc">
					{#each paragraphs as paragraph, i (i)}
						<p class:lead={i === 0}>{paragraph}</p>
					{/each}
				</div>
				<div class="rule-bottom"><HardRule weight="bracket" /></div>
			{:else}
				<!-- One rule, not two with a gap between them. -->
				<div class="rule-only"><HardRule weight="bracket" /></div>
			{/if}

			<dl class="meta">
				<div class="entry">
					<dt><MonoKicker size="md" tone="caption">Series</MonoKicker></dt>
					<dd>
						{#if book.series}{book.series}{book.series_idx != null
								? ` #${book.series_idx}`
								: ''}{:else}—{/if}
					</dd>
				</div>

				{#if publishedValue}
					<div class="entry">
						<dt><MonoKicker size="md" tone="caption">Published</MonoKicker></dt>
						<dd>{publishedValue}</dd>
					</div>
				{/if}

				{#if book.isbn}
					<div class="entry">
						<dt><MonoKicker size="md" tone="caption">ISBN</MonoKicker></dt>
						<dd class="isbn">{book.isbn}</dd>
					</div>
				{/if}

				{#if book.language}
					<div class="entry">
						<dt><MonoKicker size="md" tone="caption">Language</MonoKicker></dt>
						<dd class="lang">{book.language}</dd>
					</div>
				{/if}

				{#if showPages}
					<div class="entry">
						<dt><MonoKicker size="md" tone="caption">Pages</MonoKicker></dt>
						<dd>{book.page_count}</dd>
					</div>
				{/if}

				{#if sizeValue}
					<div class="entry">
						<dt><MonoKicker size="md" tone="caption">File size</MonoKicker></dt>
						<dd>{sizeValue}</dd>
					</div>
				{/if}
			</dl>

			{#if book.tags && book.tags.length > 0}
				<div class="tags">
					<MonoKicker size="md" tone="caption">Tags</MonoKicker>
					<div class="chips">
						{#each book.tags as tag (tag)}
							<a class="chip" href={tagHref(tag)}>{tag}</a>
						{/each}
					</div>
				</div>
			{/if}
		</div>
	</main>

	{#if data.related.length > 0}
		<section class="more">
			<HardRule weight="ribbon">More from {book.author}</HardRule>
			<div class="more-inner">
				<div class="more-grid">
					{#each data.related as related (related.id)}
						{@const year = publicationYear(related.published_at)}
						{@const href = `/libraries/${library.id}/books/${related.id}`}
						<article class="more-tile">
							<!-- tabindex/aria-hidden: the title link below is the real one.
							     Two links to one href are two tab stops and two identical
							     announcements. -->
							<a class="more-cover-link" {href} tabindex="-1" aria-hidden="true">
								{#if related.coverUrl}
									<div class="more-cover">
										<img src={related.coverUrl} alt="" loading="lazy" />
									</div>
								{:else}
									<div class="more-cover more-fallback">
										<MonoKicker size="sm" tone="paper">{formatLabel(related.format)}</MonoKicker>
										<span class="fallback-title">{related.title}</span>
										{#if related.author}
											<MonoKicker size="sm" tone="paper">{related.author}</MonoKicker>
										{/if}
									</div>
								{/if}
							</a>

							<div class="more-kicker">
								<MonoKicker size="md" tone="ink"
									>{formatLabel(related.format)}{year ? ` · ${year}` : ''}</MonoKicker
								>
							</div>

							<a class="more-title" {href}>{related.title}</a>

							{#if related.author}
								<p class="more-author">by {related.author}</p>
							{/if}
						</article>
					{/each}
				</div>
			</div>
		</section>
	{/if}

	<Footer isAdmin={data.isAdmin} />
</div>

<style>
	/* 100vh first, then 100dvh: on mobile Safari/Chrome 100vh is the LARGE
	   viewport, so with the URL bar on screen the footer starts below the fold. */
	.detail-page {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
		min-height: 100dvh;
		background: var(--paper-white);
	}

	/* The bar uppercases everything it contains, which turns a signed-in address
	   into a shouted one. Qualified with the element on purpose: UtilityBar styles
	   this span through `.utility-right > :global(*)`, which ties on specificity,
	   so a bare class would be decided by stylesheet order — and the mobile
	   `display: none` below has to win outright. */
	span.session-email {
		text-transform: none;
		letter-spacing: normal;
	}

	/* ---- Breadcrumb row ---- */

	/* The border is full-bleed; the chain inside sits in the shared container. */
	.crumb-row {
		padding-block: var(--space-16);
		border-bottom: 1px solid var(--hairline-tint);
	}

	/* ONE container rule, shared by the crumb row, the feature grid and the "More"
	   strip. 24px rather than 32: AppNav's inner row is hard-coded to 1280px with
	   24px padding, and a wider content column would not align with the nav above. */
	.crumb-inner,
	.feature,
	.more-inner {
		width: 100%;
		max-width: 1280px;
		margin: 0 auto;
		padding-inline: var(--space-24);
		box-sizing: border-box;
	}

	/* :global() is mandatory — a class passed as a prop is rendered inside
	   Breadcrumb's template and never receives this route's scoping hash.
	   Truncation is VISUAL only; the full title still reaches the DOM. */
	.crumb-row :global(.crumbs .current) {
		display: inline-block;
		max-width: 48ch;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		vertical-align: bottom;
	}

	/* ---- Feature layout ---- */

	.feature {
		flex: 1;
		display: grid;
		grid-template-columns: 360px 1fr;
		gap: var(--space-64);
		align-items: start;
		padding-top: var(--space-64);
		padding-bottom: var(--space-64);
	}

	/* ---- Left column ---- */

	.cover-stack {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.cover {
		width: 360px;
		height: 540px;
		display: block;
		object-fit: cover;
		border-radius: 0;
	}

	/* C.3's ink block at this screen's size, so the grid and the detail agree. */
	.fallback {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		box-sizing: border-box;
		padding: 28px var(--space-24);
		background: var(--page-ink);
		color: var(--paper-white);
	}

	.fallback-title {
		font-family: var(--font-display);
		font-size: 56px;
		font-weight: 400;
		line-height: 0.96;
		letter-spacing: -0.5px;
		color: var(--paper-white);
		overflow-wrap: anywhere;
	}

	.cta-primary {
		margin-top: var(--space-24);
	}

	.cta-secondary {
		margin-top: var(--space-12);
	}

	/* 48px is not B.6's default (size="md" is ~44px), and a class on <Button> lands
	   with BUTTON's scope hash — so it is reached from here with :global(). */
	.cover-stack :global(.cta) {
		width: 100%;
		height: 48px;
	}

	.actions {
		list-style: none;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-16);
		margin: var(--space-24) 0 0;
		padding: 0;
	}

	/* B.6's tertiary is 16px/400/no-caps; the prompt wants Inter 14 UPPERCASE here.
	   Reached caller-side rather than by editing the primitive — three screens will
	   want this form, and deciding it belongs in B.6 is a cross-story change. */
	.actions :global(.act) {
		font-size: 14px;
		letter-spacing: 0.4px;
		text-transform: uppercase;
	}

	/* Byte-identical to C.1's error block and C.3's upload results — no red, no
	   green, no shadow, no overlay. */
	.notice {
		margin-top: var(--space-16);
		padding: 14px var(--space-16);
		border: 2px solid var(--wired-black);
		border-radius: 0;
		background: var(--paper-white);
	}

	.notice-message {
		margin: 6px 0 0;
		font-family: var(--font-serif);
		font-size: 16px;
		line-height: 1.5;
		color: var(--page-ink);
	}

	/* ---- Right column ---- */

	.article {
		min-width: 0;
	}

	.hero {
		margin: var(--space-8) 0 0;
		font-family: var(--font-display);
		font-size: 64px;
		font-weight: 400;
		line-height: 1.05;
		letter-spacing: -0.5px;
		color: var(--page-ink);
		/* A long unbroken title at 64px has no break opportunity and would otherwise
		   run straight out of the column. */
		overflow-wrap: anywhere;
	}

	.byline {
		margin: var(--space-12) 0 0;
		font-family: var(--font-serif);
		font-size: 19px;
		line-height: 1.47;
		color: var(--page-ink);
	}

	.byline-link {
		color: inherit;
		text-decoration: none;
		transition: color 150ms linear;
	}

	.byline-link:hover {
		color: var(--link-blue);
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-underline-offset: 4px;
	}

	.byline-link:focus-visible {
		outline: 2px solid var(--wired-black);
		outline-offset: 2px;
	}

	/* One row, left-aligned, wrapping on narrow viewports rather than restacking
	   by media query. */
	.progress {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-16);
		margin-top: var(--space-16);
	}

	.rail {
		position: relative;
		display: block;
		width: 200px;
		height: 4px;
		background: var(--hairline-tint);
	}

	.fill {
		position: absolute;
		inset: 0 auto 0 0;
		display: block;
		height: 100%;
		background: var(--wired-black);
	}

	/* ---- Description ---- */

	.rule-top,
	.rule-only {
		margin-top: var(--space-32);
	}

	.rule-bottom {
		margin-top: var(--space-32);
	}

	.desc {
		margin-top: var(--space-32);
	}

	/* The 16px base is written FIRST and .lead overrides it. The prototype relies
	   on selector specificity instead, which inverts the moment anyone reorders the
	   file. */
	.desc p {
		margin: 0 0 var(--space-16);
		font-family: var(--font-serif);
		font-size: 16px;
		line-height: 1.5;
		letter-spacing: 0.09px;
		color: var(--page-ink);
	}

	.desc p:last-child {
		margin-bottom: 0;
	}

	.desc p.lead {
		font-size: 19px;
		line-height: 1.47;
		letter-spacing: 0.108px;
	}

	/* ---- Metadata ---- */

	/* 20px row gap is off DESIGN.md's ramp; the prompt sanctions it here, so it is
	   a deliberate literal rather than a token. */
	.meta {
		display: grid;
		grid-template-columns: 1fr 1fr;
		column-gap: var(--space-32);
		row-gap: 20px;
		margin: var(--space-32) 0 0;
	}

	/* The wrapper is required: a <dl> may not put <dt>/<dd> directly into a grid
	   and still place each pair as a unit. */
	.entry {
		min-width: 0;
	}

	.meta dd {
		margin: var(--space-4) 0 0;
		font-family: var(--font-sans);
		font-size: 16px;
		color: var(--page-ink);
		overflow-wrap: anywhere;
	}

	/* The one mono <dd> on the screen. */
	.meta dd.isbn {
		font-family: var(--font-mono);
		font-size: 15px;
		letter-spacing: 0.4px;
	}

	.meta dd.lang {
		text-transform: uppercase;
	}

	/* ---- Tags ---- */

	.tags {
		margin-top: var(--space-32);
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-8);
		margin-top: var(--space-8);
	}

	/* Hand-rolled rather than <StatusTag>: B.9's default is mono 12px in a fixed
	   22px box with no hover, and it renders a <span> where these need to be real
	   links into the grid's ?tags= filter. Text is author-cased in the markup and
	   shouted here. */
	.chip {
		font-family: var(--font-sans);
		font-size: 14px;
		font-weight: 700;
		letter-spacing: 0.3px;
		text-transform: uppercase;
		border: 2px solid var(--wired-black);
		border-radius: 0;
		background: var(--paper-white);
		color: var(--wired-black);
		padding: var(--space-8) 14px;
		line-height: 1;
		text-decoration: none;
		transition:
			background-color 150ms linear,
			color 150ms linear;
	}

	.chip:hover {
		background: var(--wired-black);
		color: var(--paper-white);
	}

	.chip:focus-visible {
		outline: 2px solid var(--wired-black);
		outline-offset: 2px;
	}

	/* ---- More from this author ---- */

	/* The ribbon is full-bleed; only its label sits in the shared container. */
	.more {
		padding-top: 96px;
		padding-bottom: var(--space-64);
	}

	.more-inner {
		padding-top: var(--space-32);
	}

	.more-grid {
		display: grid;
		justify-content: start;
	}

	.more-tile {
		position: relative;
		display: flex;
		flex-direction: column;
		padding: 0 var(--space-16);
	}

	/* The printerly column fold: a 1px rule on the LEFT edge of every tile except
	   the first in its row. Per TILE, not on the grid container — a container
	   pseudo-element cannot know where a wrapped row starts. */
	.more-tile::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		width: 1px;
		background: var(--wired-black);
	}

	.more-cover-link {
		display: block;
		text-decoration: none;
	}

	.more-cover {
		width: 100%;
		aspect-ratio: 2 / 3;
		display: block;
		border-radius: 0;
	}

	.more-cover img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.more-fallback {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		box-sizing: border-box;
		padding: 18px var(--space-16);
		background: var(--page-ink);
		color: var(--paper-white);
	}

	.more-fallback .fallback-title {
		font-size: 26px;
		line-height: 1;
		letter-spacing: -0.3px;
	}

	.more-kicker {
		margin-top: var(--space-12);
	}

	.more-title {
		margin-top: var(--space-4);
		font-family: var(--font-display);
		font-size: 22px;
		font-weight: 400;
		line-height: 1.18;
		letter-spacing: -0.2px;
		color: var(--page-ink);
		text-decoration: none;
		overflow-wrap: anywhere;
		transition: color 150ms linear;
	}

	/* Hovering the COVER must colour the title too. Only colour transitions — no
	   lift, no zoom, no shadow. */
	.more-tile:hover .more-title,
	.more-tile:focus-within .more-title {
		color: var(--link-blue);
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-underline-offset: 4px;
	}

	.more-title:focus-visible {
		outline: 2px solid var(--wired-black);
		outline-offset: 2px;
	}

	.more-author {
		margin: 6px 0 0;
		font-family: var(--font-serif);
		font-size: 16px;
		line-height: 1.4;
		color: var(--page-ink);
	}

	/* ---- Responsive ramp ----
	   Mono kickers are absent from every block on purpose: DESIGN.md §8 locks them
	   at 13px and they never scale.

	   EVERY nth-child modulus lives inside its own min-width-bounded @media block.
	   A media query adds NO specificity, so an unbounded `.more-tile:nth-child(4n+1)`
	   (0,2,1) outranks any `.more-tile::before` reset (0,1,1) a narrower block can
	   write — and `4n + 1` still MATCHES at three columns. That exact cascade is the
	   bug that shipped in C.3 with every string-presence guard green. */

	@media (min-width: 1280px) {
		.more-grid {
			grid-template-columns: repeat(4, 240px);
		}

		.more-tile:nth-child(4n + 1) {
			padding-left: 0;
		}

		.more-tile:nth-child(4n + 1)::before {
			display: none;
		}
	}

	@media (min-width: 1024px) and (max-width: 1279px) {
		.more-grid {
			grid-template-columns: repeat(3, 240px);
		}

		.more-tile:nth-child(3n + 1) {
			padding-left: 0;
		}

		.more-tile:nth-child(3n + 1)::before {
			display: none;
		}
	}

	/* Two columns and below drop the folds entirely, consistent with C.3. */
	@media (min-width: 768px) and (max-width: 1023px) {
		.more-grid {
			grid-template-columns: repeat(2, 240px);
		}

		.more-tile {
			padding-left: 0;
		}

		.more-tile::before {
			display: none;
		}
	}

	@media (max-width: 1023px) {
		.hero {
			font-size: 48px;
			line-height: 1.08;
		}

		.more {
			padding-top: var(--space-48);
			padding-bottom: var(--space-32);
		}
	}

	@media (max-width: 767px) {
		.crumb-inner,
		.feature,
		.more-inner {
			padding-inline: var(--space-16);
		}

		/* The bar has no room for breadcrumb + address + two controls at 375px, and
		   the address is the one item that is not a control. */
		span.session-email {
			display: none;
		}

		.hero {
			font-size: 40px;
			line-height: 1.12;
		}

		/* The epic's only responsive requirement: the cover stack moves above the
		   article and the page flows in one column. */
		.feature {
			grid-template-columns: 1fr;
			gap: var(--space-32);
		}

		/* The height must be released with the width, or a full-width cover keeps a
		   540px box and distorts. */
		.cover {
			width: 100%;
			max-width: 360px;
			height: auto;
			aspect-ratio: 2 / 3;
		}

		.meta {
			grid-template-columns: 1fr;
		}

		.more-grid {
			grid-template-columns: 1fr;
		}

		.more-tile {
			padding-left: 0;
			padding-right: 0;
		}

		.more-tile::before {
			display: none;
		}
	}
</style>
