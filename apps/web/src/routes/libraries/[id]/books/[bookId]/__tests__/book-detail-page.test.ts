import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import DetailPage from '../+page.svelte';
import { load, actions } from '../+page.server';
import { getBook, getLibrary, getReadingProgress, listLibraryBooks } from '$lib/server/api';
import type { Book, BookWithProgress } from '@digital-library/shared';

// Resolved in two steps on purpose: a literal `new URL('../+page.svelte',
// import.meta.url)` is Vite's asset-URL pattern and gets rewritten to an
// http://localhost asset path, which fileURLToPath then rejects.
const pageSource = join(dirname(fileURLToPath(import.meta.url)), '../+page.svelte');

// This file lives in __tests__/ rather than beside the route as +page.test.ts:
// that filename is picked up by svelte-kit sync as a route file and breaks it
// (Epic 01 A.4 lost a test to it).
//
// jsdom does no layout and does not compute Svelte scoped <style>, so the two
// column grid, the 200x4 rail's painted width, the chip hover inversion and the
// column folds are all visual-check items — asserting them here would pass
// vacuously (getComputedStyle returns empty strings). What IS testable:
// structure, link targets, derived copy, the load contract, and — for the
// palette/fold/no-chrome ACs — the route source itself.

// Aliased to the REAL payload types plus the load's computed coverUrl rather than
// re-declared: a hand-written parallel shape behind `as never` stays green when
// the API stops sending a field, which is the one regression a fixture type
// exists to catch.
type DetailBook = Book & { coverUrl?: string };
type RelatedBook = BookWithProgress & { coverUrl?: string };

function book(overrides: Partial<DetailBook> = {}): DetailBook {
	return {
		id: 'bk-1',
		library_id: 'lib-1',
		title: 'Exhalation',
		author: 'Ted Chiang',
		format: 'epub',
		file_path: '/books/exhalation.epub',
		published_at: '2019-05-07',
		created_at: '2026-08-14 10:00:00',
		...overrides
	};
}

function related(overrides: Partial<RelatedBook> = {}): RelatedBook {
	return { ...book(), progress_position: null, ...overrides } as RelatedBook;
}

const reader = { id: 'u1', email: 'luigi@pharosgraph.com', is_admin: false, created_at: '' };
const admin = { ...reader, id: 'u2', email: 'admin@localhost.local', is_admin: true };

function pageData(overrides: Record<string, unknown> = {}) {
	return {
		library: { id: 'lib-1', name: 'Fiction', created_at: '2026-01-04 09:00:00' },
		book: book(),
		progress: { position: null, updated_at: null },
		related: [] as RelatedBook[],
		isAdmin: false,
		user: reader,
		...overrides
	};
}

function renderPage(overrides: Record<string, unknown> = {}, form: unknown = null) {
	return render(DetailPage, { data: pageData(overrides), form } as never);
}

describe('/libraries/[id]/books/[bookId] — head and hero', () => {
	test('the kicker composes tag, format and year', () => {
		const { container } = renderPage({
			book: book({ tags: ['Science fiction', 'Short stories'] })
		});
		expect(container.querySelector('.article .mono-kicker')?.textContent).toBe(
			'Science fiction · EPUB · 2019'
		);
	});

	// Every segment is optional and the missing ones take their separators with
	// them, so nothing renders a leading or trailing "·".
	test('a book with no tags and no date renders the bare format', () => {
		const { container } = renderPage({
			book: book({ tags: undefined, published_at: undefined })
		});
		const kicker = container.querySelector('.article .mono-kicker')?.textContent;
		expect(kicker).toBe('EPUB');
		expect(kicker).not.toContain('·');
	});

	test('the title is the page hero and the document title', () => {
		const { container } = renderPage();
		expect(container.querySelector('h1.hero')?.textContent).toBe('Exhalation');
		expect(document.title).toBe('Exhalation · Cuatro Library');
	});

	test('the byline links the author into the grid filter', () => {
		const { container } = renderPage();
		const byline = container.querySelector('.byline');
		expect(byline?.textContent?.replace(/\s+/g, ' ').trim()).toBe('by Ted Chiang');

		const link = byline?.querySelector('a.byline-link');
		expect(link?.getAttribute('href')).toBe('/libraries/lib-1?author=Ted%20Chiang');
	});

	test('a book with no author renders no byline at all', () => {
		const { container } = renderPage({ book: book({ author: undefined }) });
		expect(container.querySelector('.byline')).toBeNull();
	});
});

describe('/libraries/[id]/books/[bookId] — cover stack', () => {
	test('a book with a cover renders an eager image with no duplicate alt text', () => {
		const { container } = renderPage({
			book: book({ coverUrl: '/files/covers/exhalation.jpg' })
		});

		const img = container.querySelector('img.cover');
		expect(img?.getAttribute('src')).toBe('/files/covers/exhalation.jpg');
		expect(img?.getAttribute('loading')).toBe('eager');
		expect(img?.getAttribute('alt')).toBe('');
		expect(container.querySelector('.cover.fallback')).toBeNull();
	});

	// The prototype burns a progress bar and gradient overlays into a synthetic
	// cover; progress lives in the right-column strip only.
	test('a book with no cover renders the ink fallback and no image', () => {
		const { container } = renderPage();

		const fallback = container.querySelector('.cover.fallback');
		expect(fallback).not.toBeNull();
		expect(container.querySelector('.cover-stack img')).toBeNull();
		expect(fallback?.querySelector('.fallback-title')?.textContent).toBe('Exhalation');
		expect(fallback?.textContent).toContain('EPUB');
		expect(fallback?.querySelector('.rail')).toBeNull();
	});

	test('the fallback drops the author line when there is no author', () => {
		const { container } = renderPage({ book: book({ author: undefined }) });
		const kickers = [...(container.querySelectorAll('.cover.fallback .mono-kicker') ?? [])];
		expect(kickers.map((k) => k.textContent)).toEqual(['EPUB']);
	});

	test('Open reader is a real link to the reader route', () => {
		const { container } = renderPage();
		const cta = container.querySelector('.cta-primary a');
		expect(cta?.getAttribute('href')).toBe('/libraries/lib-1/books/bk-1/read');
		expect(cta?.textContent?.trim()).toBe('Open reader');
	});

	// The prototype relabels this to "Read Again" when finished; the prompt is
	// explicit that the label stays and the state is carried by the progress strip.
	test('the primary label stays Open reader even for a finished book', () => {
		const { container } = renderPage({
			book: book({ format: 'pdf', page_count: 288 }),
			progress: { position: '288', updated_at: '2026-08-14 08:00:00' }
		});

		expect(container.querySelector('.cta-primary a')?.textContent?.trim()).toBe('Open reader');
		expect(container.textContent).not.toContain('Read Again');
		expect(container.querySelector('.progress')?.textContent).toContain('Finished');
	});

	test('the download link carries a filename so the file does not open inline', () => {
		const { container } = renderPage();
		const download = container.querySelector('.actions a[download]');
		expect(download?.getAttribute('href')).toBe('/api/books/bk-1/file');
		expect(download?.getAttribute('download')).toBe('Exhalation.epub');
		expect(download?.textContent?.trim()).toBe('Download original');
	});
});

describe('/libraries/[id]/books/[bookId] — reading progress strip', () => {
	test('an unread book shows the label alone — no rail, no stamp', () => {
		const { container } = renderPage();

		const strip = container.querySelector('.progress');
		expect(strip?.textContent?.trim()).toBe('Unread');
		expect(strip?.querySelector('.rail')).toBeNull();
		expect(strip?.textContent).not.toContain('Last opened');
	});

	// A CFI carries no fraction of the whole, and an unfillable rail is worse than
	// none at all.
	test('an EPUB CFI shows the label and stamp but no rail', () => {
		const { container } = renderPage({
			progress: { position: 'epubcfi(/6/14!/4/2)', updated_at: '2026-08-14 07:00:00' }
		});

		const strip = container.querySelector('.progress');
		expect(strip?.textContent).toContain('Reading');
		expect(strip?.textContent).toContain('Last opened');
		expect(strip?.querySelector('.rail')).toBeNull();
	});

	test('a part-read PDF fills the rail to exactly the printed percentage', () => {
		const { container } = renderPage({
			book: book({ format: 'pdf', page_count: 288 }),
			progress: { position: '121', updated_at: '2026-08-14 07:00:00' }
		});

		const strip = container.querySelector('.progress');
		expect(strip?.textContent).toContain('Reading · 42%');
		expect(strip?.querySelector('.rail .fill')?.getAttribute('style')).toContain('width: 42%');
	});

	test('a finished book fills the rail completely', () => {
		const { container } = renderPage({
			book: book({ format: 'pdf', page_count: 288 }),
			progress: { position: '288', updated_at: '2026-08-14 07:00:00' }
		});
		expect(container.querySelector('.rail .fill')?.getAttribute('style')).toContain('width: 100%');
	});

	// relative() returns null for a missing stamp — the node goes rather than
	// printing "Last opened null".
	test('a null stamp renders no Last opened node', () => {
		const { container } = renderPage({
			progress: { position: 'epubcfi(/6/14!/4/2)', updated_at: null }
		});

		const strip = container.querySelector('.progress');
		expect(strip?.textContent).toContain('Reading');
		expect(strip?.textContent).not.toContain('Last opened');
		expect(strip?.textContent).not.toContain('null');
	});
});

describe('/libraries/[id]/books/[bookId] — description', () => {
	test('blank lines split the description into paragraphs, the first a lead', () => {
		const { container } = renderPage({
			book: book({ description: 'First para.\n\nSecond para.\n\n\nThird para.' })
		});

		const paragraphs = [...container.querySelectorAll('.desc p')];
		expect(paragraphs.map((p) => p.textContent)).toEqual([
			'First para.',
			'Second para.',
			'Third para.'
		]);
		expect(paragraphs[0].classList.contains('lead')).toBe(true);
		expect(paragraphs[1].classList.contains('lead')).toBe(false);
	});

	test('a description with no blank line is one paragraph', () => {
		const { container } = renderPage({
			book: book({ description: 'One line only.\nStill the same paragraph.' })
		});
		expect(container.querySelectorAll('.desc p')).toHaveLength(1);
	});

	test('the description is bracketed by two rules', () => {
		const { container } = renderPage({ book: book({ description: 'Something.' }) });
		expect(container.querySelector('.rule-top')).not.toBeNull();
		expect(container.querySelector('.rule-bottom')).not.toBeNull();
		expect(container.querySelector('.rule-only')).toBeNull();
	});

	// One rule, not two with an empty gap between them.
	test('a book with no description renders a single rule and no paragraphs', () => {
		const { container } = renderPage();
		expect(container.querySelector('.desc')).toBeNull();
		expect(container.querySelector('.rule-only')).not.toBeNull();
		expect(container.querySelector('.rule-top')).toBeNull();
	});
});

describe('/libraries/[id]/books/[bookId] — metadata list', () => {
	function entries(container: HTMLElement) {
		return [...container.querySelectorAll('.meta .entry')].map((e) => ({
			label: e.querySelector('dt')?.textContent,
			value: e.querySelector('dd')?.textContent?.trim()
		}));
	}

	// Series is the one row that always shows; the em-dash says "none" out loud
	// rather than leaving a hole in the two-column grid.
	test('a book with no series still renders the row, as an em-dash', () => {
		const { container } = renderPage();
		const series = entries(container).find((e) => e.label === 'Series');
		expect(series?.value).toBe('—');
	});

	// `!= null`, not truthy: volume zero is a real volume.
	test('series index zero renders as #0', () => {
		const { container } = renderPage({
			book: book({ series: 'Remembrance', series_idx: 0 })
		});
		expect(entries(container).find((e) => e.label === 'Series')?.value).toBe('Remembrance #0');
	});

	test('a series with no index renders the name alone', () => {
		const { container } = renderPage({ book: book({ series: 'Remembrance' }) });
		expect(entries(container).find((e) => e.label === 'Series')?.value).toBe('Remembrance');
	});

	test('published prefers the four-digit year', () => {
		const { container } = renderPage();
		expect(entries(container).find((e) => e.label === 'Published')?.value).toBe('2019');
	});

	// Falls back to the raw string so a non-year value is not silently hidden.
	test('a non-year publication value survives rather than disappearing', () => {
		const { container } = renderPage({ book: book({ published_at: 'n.d.' }) });
		expect(entries(container).find((e) => e.label === 'Published')?.value).toBe('n.d.');
	});

	test('the ISBN value is the one mono dd', () => {
		const { container } = renderPage({ book: book({ isbn: '9781101972083' }) });

		const isbn = container.querySelector('.meta dd.isbn');
		expect(isbn?.textContent?.trim()).toBe('9781101972083');
		expect(container.querySelectorAll('.meta dd.isbn')).toHaveLength(1);
	});

	// A page_count of 0 is a broken extraction, not a zero-page book.
	test('a page count of zero hides the row rather than printing it', () => {
		const { container } = renderPage({ book: book({ page_count: 0 }) });
		expect(entries(container).map((e) => e.label)).not.toContain('Pages');

		const real = renderPage({ book: book({ page_count: 288 }) });
		expect(entries(real.container).find((e) => e.label === 'Pages')?.value).toBe('288');
	});

	test('a zero file size hides the row; a real one is formatted', () => {
		const { container } = renderPage({ book: book({ file_size: 0 }) });
		expect(entries(container).map((e) => e.label)).not.toContain('File size');

		const real = renderPage({ book: book({ file_size: 500 * 1024 }) });
		expect(entries(real.container).find((e) => e.label === 'File size')?.value).toBe('500 KB');
	});

	test('a fully populated book renders all six rows in order', () => {
		const { container } = renderPage({
			book: book({
				series: 'Remembrance',
				series_idx: 2,
				isbn: '9781101972083',
				language: 'en',
				page_count: 288,
				file_size: 500 * 1024
			})
		});

		expect(entries(container).map((e) => e.label)).toEqual([
			'Series',
			'Published',
			'ISBN',
			'Language',
			'Pages',
			'File size'
		]);
	});
});

describe('/libraries/[id]/books/[bookId] — tags', () => {
	test('each tag is a link into the grid filter', () => {
		const { container } = renderPage({
			book: book({ tags: ['Science fiction', 'Short stories'] })
		});

		const chips = [...container.querySelectorAll('a.chip')];
		expect(chips.map((c) => c.textContent)).toEqual(['Science fiction', 'Short stories']);
		expect(chips.map((c) => c.getAttribute('href'))).toEqual([
			'/libraries/lib-1?tags=Science%20fiction',
			'/libraries/lib-1?tags=Short%20stories'
		]);
	});

	// Removing the shipped rounded-full pill is a named acceptance criterion, and
	// these navigate, so they are anchors rather than the prototype's buttons.
	test('no chip is a pill or a button', () => {
		const { container } = renderPage({ book: book({ tags: ['Science fiction'] }) });

		const chip = container.querySelector('.chip');
		expect(chip?.tagName.toLowerCase()).toBe('a');
		expect(chip?.getAttribute('class')).not.toContain('rounded-full');
	});

	test('a book with no tags renders no tag block', () => {
		const { container } = renderPage();
		expect(container.querySelector('.tags')).toBeNull();
	});
});

describe('/libraries/[id]/books/[bookId] — More from this author', () => {
	const four = [
		related({ id: 'r1', title: 'Stories of Your Life and Others' }),
		related({ id: 'r2', title: 'The Lifecycle of Software Objects' }),
		related({ id: 'r3', title: 'Tower of Babylon' }),
		related({ id: 'r4', title: 'Hell Is the Absence of God' })
	];

	test('renders one tile per related book, titled and linked', () => {
		const { container } = renderPage({ related: four });

		const tiles = [...container.querySelectorAll('.more-tile')];
		expect(tiles).toHaveLength(4);
		expect(container.querySelectorAll('.more-title')[0].getAttribute('href')).toBe(
			'/libraries/lib-1/books/r1'
		);
	});

	test('the ribbon names the author, author-cased', () => {
		const { container } = renderPage({ related: four });
		const ribbon = container.querySelector('.more .ribbon-text');
		expect(ribbon?.textContent).toBe('More from Ted Chiang');
	});

	// A book with no author, or the only book by its author, is a common real case.
	test('the whole module is absent when there is nothing related', () => {
		const { container } = renderPage();
		expect(container.querySelector('.more')).toBeNull();
	});

	test('the tile cover link is hidden from assistive tech; the title link is not', () => {
		const { container } = renderPage({ related: four });

		const cover = container.querySelector('.more-tile a.more-cover-link');
		expect(cover?.getAttribute('tabindex')).toBe('-1');
		expect(cover?.getAttribute('aria-hidden')).toBe('true');

		const title = container.querySelector('.more-tile a.more-title');
		expect(title?.getAttribute('tabindex')).toBeNull();
		expect(title?.getAttribute('aria-hidden')).toBeNull();
	});

	test('tile covers are lazy, unlike the eager lead cover', () => {
		const { container } = renderPage({
			related: [related({ id: 'r1', coverUrl: '/files/covers/r1.jpg' })]
		});
		expect(container.querySelector('.more-cover img')?.getAttribute('loading')).toBe('lazy');
	});

	test('the tile kicker names the format and year', () => {
		const { container } = renderPage({ related: [related({ id: 'r1' })] });
		expect(container.querySelector('.more-kicker')?.textContent).toBe('EPUB · 2019');
	});
});

describe('/libraries/[id]/books/[bookId] — aspirational actions and the notice', () => {
	test('no notice is shown until something asks for one', () => {
		const { container } = renderPage();
		expect(container.querySelector('.notice')).toBeNull();
	});

	test('Send to Kindle reveals the ROADMAP-pinned copy', async () => {
		const { container } = renderPage();

		const buttons = [...container.querySelectorAll('button')];
		const kindle = buttons.find((b) => b.textContent?.trim() === 'Send to Kindle');
		expect(kindle).toBeTruthy();
		kindle!.click();
		await Promise.resolve();

		const notice = container.querySelector('.notice');
		expect(notice?.getAttribute('role')).toBe('status');
		expect(notice?.querySelector('.notice-message')?.textContent).toBe(
			'Kindle send is not wired yet. Coming in Epic 06.'
		);
		expect(notice?.querySelector('.mono-kicker')?.textContent).toBe('Not wired');
	});

	// One notice at a time: the second message REPLACES the first rather than
	// stacking a second bordered block down the column.
	test('a second aspirational action replaces the message rather than stacking', async () => {
		const { container } = renderPage();
		const buttons = () => [...container.querySelectorAll('button')];

		buttons()
			.find((b) => b.textContent?.trim() === 'Send to Kindle')!
			.click();
		await Promise.resolve();

		buttons()
			.find((b) => b.textContent?.trim() === 'Edit metadata')!
			.click();
		await Promise.resolve();

		expect(container.querySelectorAll('.notice')).toHaveLength(1);
		expect(container.querySelector('.notice-message')?.textContent).toBe(
			'Metadata editing is not wired yet. Coming in Epic 05.'
		);
	});

	// A failed delete uses the same single feedback surface — only the kicker word
	// differs, exactly as C.1's error block and C.3's upload results do.
	test('a delete failure renders through the same notice block', () => {
		const { container } = renderPage({ isAdmin: true }, { error: 'Admin only.' });

		const notice = container.querySelector('.notice');
		expect(notice?.querySelector('.mono-kicker')?.textContent).toBe('Error');
		expect(notice?.querySelector('.notice-message')?.textContent).toBe('Admin only.');
	});
});

describe('/libraries/[id]/books/[bookId] — admin affordances', () => {
	// DELETE /api/books/:id returns 403 "Admin only." for everyone else, so an
	// ungated control is a button that always fails.
	test('a reader is offered no Remove control', () => {
		const { container } = renderPage();
		expect(container.textContent).not.toContain('Remove from library');
		expect(container.querySelector('form[action="?/delete"]')).toBeNull();
	});

	test('an admin gets a Remove form posting to the delete action', () => {
		const { container } = renderPage({ isAdmin: true, user: admin });

		const form = container.querySelector('form[action="?/delete"]');
		expect(form?.getAttribute('method')?.toUpperCase()).toBe('POST');
		expect(form?.querySelector('button[type="submit"]')?.textContent?.trim()).toBe(
			'Remove from library'
		);
	});

	// A form inside an anchor is invalid and swallows the submit.
	test('the remove form is not nested inside a link', () => {
		const { container } = renderPage({ isAdmin: true, user: admin });
		expect(container.querySelector('a form[action="?/delete"]')).toBeNull();
	});
});

describe('/libraries/[id]/books/[bookId] — shell', () => {
	// Three segments, not four: the book title lives in the B.11 breadcrumb row
	// below, not in the utility bar.
	test('the utility bar carries three segments, ending at the library name', () => {
		const { container } = renderPage();
		const crumbs = [...container.querySelectorAll('.utility-left .crumb')].map(
			(c) => c.textContent
		);
		expect(crumbs).toEqual(['Cuatro Library', 'Libraries', 'Fiction']);
	});

	test('the breadcrumb row carries three crumbs, the last uncliskable and current', () => {
		const { container } = renderPage();

		const chain = container.querySelector('.crumb-row .breadcrumb');
		expect(chain?.getAttribute('aria-label')).toBe('Breadcrumb');
		expect(chain?.getAttribute('class')).toContain('crumbs');

		const links = [...(chain?.querySelectorAll('a.crumb') ?? [])];
		expect(links.map((a) => a.getAttribute('href'))).toEqual(['/', '/libraries/lib-1']);

		const current = chain?.querySelector('.current');
		expect(current?.getAttribute('aria-current')).toBe('page');
		expect(current?.tagName.toLowerCase()).toBe('span');
	});

	// Truncation is a visual measure only — the ellipsis is painted by CSS, so the
	// full title must still reach the DOM for a screen reader to announce it.
	test('a very long title still reaches the breadcrumb DOM in full', () => {
		const long =
			'The Complete Annotated Reference Edition Of Extremely Long Book Titles And Other Curiosities';
		const { container } = renderPage({ book: book({ title: long }) });
		expect(container.querySelector('.crumb-row .current')?.textContent).toBe(long);
	});

	test('the email carries the hook that unshouts it and hides it on mobile', () => {
		const { container } = renderPage();
		expect(container.querySelector('.utility-right span.session-email')?.textContent).toBe(
			'luigi@pharosgraph.com'
		);
	});

	test('keeps the sign-out POST form the logout route reads', () => {
		const { container } = renderPage();
		const form = container.querySelector('.utility-right form[action="/logout"]');
		expect(form?.getAttribute('method')?.toUpperCase()).toBe('POST');
		expect(form?.querySelector('button[type="submit"]')?.textContent).toBe('Sign out');
	});

	test('renders the two round nav icons with accessible names', () => {
		const { container } = renderPage();
		const labels = [...container.querySelectorAll('.round-icon-btn')].map((b) =>
			b.getAttribute('aria-label')
		);
		expect(labels).toEqual(['Search', 'Account']);
	});

	// The epic AC never mentions a footer; the design prompt requires one.
	test('renders the footer, admin-aware', () => {
		const { container } = renderPage();
		expect(container.querySelector('.footer')).not.toBeNull();
		expect(container.querySelector('.footer a[href="/admin"]')).toBeNull();

		const asAdmin = renderPage({ isAdmin: true, user: admin });
		expect(asAdmin.container.querySelector('.footer a[href="/admin"]')).not.toBeNull();
	});
});

// Author-casing is the Epic 03 convention: MonoKicker, Button, UtilityBar and
// Footer all uppercase in CSS, so the rendered pixels are identical while the DOM
// text a screen reader announces keeps real casing. These assertions are what pin
// it — a .toUpperCase() creeping into the markup turns them red.
describe('/libraries/[id]/books/[bookId] — author-cased copy', () => {
	test('never pre-shouts a string in the markup', () => {
		const { container } = renderPage(
			{
				book: book({
					format: 'pdf',
					page_count: 288,
					series: 'Remembrance',
					isbn: '9781101972083',
					language: 'en',
					file_size: 500 * 1024,
					tags: ['Science fiction']
				}),
				progress: { position: '121', updated_at: '2026-08-14 07:00:00' },
				related: [related({ id: 'r1' })],
				isAdmin: true,
				user: admin
			},
			null
		);
		const text = container.textContent ?? '';

		expect(text).toContain('Open reader');
		expect(text).toContain('Send to Kindle');
		expect(text).toContain('Download original');
		expect(text).toContain('Edit metadata');
		expect(text).toContain('Remove from library');
		expect(text).toContain('Tags');
		expect(text).toContain('Series');
		expect(text).toContain('Published');
		expect(text).toContain('Language');
		expect(text).toContain('Pages');
		expect(text).toContain('File size');
		expect(text).toContain('Reading · 42%');
		expect(text).toContain('Last opened');
		expect(text).toContain('More from Ted Chiang');

		expect(text).not.toContain('OPEN READER');
		expect(text).not.toContain('SEND TO KINDLE');
		expect(text).not.toContain('DOWNLOAD ORIGINAL');
		expect(text).not.toContain('REMOVE FROM LIBRARY');
		expect(text).not.toContain('TAGS');
		expect(text).not.toContain('FILE SIZE');
		expect(text).not.toContain('READING');
		expect(text).not.toContain('MORE FROM');
	});

	test('the unread label is author-cased too', () => {
		const { container } = renderPage();
		const text = container.textContent ?? '';
		expect(text).toContain('Unread');
		expect(text).not.toContain('UNREAD');
	});

	// EPUB/PDF/CBZ/CBR/ISBN are initialisms — caps IS their real casing.
	test('initialisms keep their real casing', () => {
		const { container } = renderPage({ book: book({ isbn: '9781101972083' }) });
		const text = container.textContent ?? '';
		expect(text).toContain('EPUB');
		expect(text).toContain('ISBN');
	});
});

// Negative: a presence-only suite stays green through a shadcn relapse. The
// FORMAT_COLORS pill and the rounded-full tags are named acceptance criteria.
describe('/libraries/[id]/books/[bookId] — no off-system chrome', () => {
	test('renders no shadcn, colored-pill or format-color classes', () => {
		const states: Record<string, unknown>[] = [
			{
				book: book({ tags: ['Science fiction'], isbn: '1', description: 'Text.' }),
				related: [related({ id: 'r1' })],
				isAdmin: true,
				user: admin
			},
			{ book: book({ format: 'pdf', page_count: 288 }), progress: { position: '121', updated_at: null } },
			{}
		];

		for (const state of states) {
			const { container } = renderPage(state);
			const offSystem = [...container.querySelectorAll('*')].filter((el) =>
				/rounded-|shadow-|bg-muted|destructive|bg-emerald|bg-red-|bg-amber-|bg-orange-|bg-stone-/.test(
					el.getAttribute('class') ?? ''
				)
			);
			expect(offSystem).toHaveLength(0);
		}
	});
});

// The jsdom substitute for the still-missing visual-verification harness: the
// only thing in the repo that goes red when someone reintroduces a shadow, a
// rounded corner, an off-palette colour, a shadcn import or a broken column fold
// on this screen.
describe('/libraries/[id]/books/[bookId] source guard', () => {
	// Comments are stripped first — the prose names the forbidden colors and would
	// false-red the scans on its own rationale. The line-comment strip is anchored
	// to the start of a line: an unanchored /\/\/[^\n]*/g also eats the tail of any
	// line holding a `//` in real content (an href="https://…"), which would
	// silently blank that line for every scan below.
	const src = readFileSync(pageSource, 'utf8')
		.replace(/\/\*[\s\S]*?\*\//g, ' ') // /* block */
		.replace(/<!--[\s\S]*?-->/g, ' ') // <!-- html -->
		.replace(/^\s*\/\/[^\n]*/gm, ' '); // // line

	test('no hex literals', () => {
		expect(src.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
	});

	// Gradients are in here because a linear-gradient() built entirely from allowed
	// var() tokens passes the hex, named-color and allowlist scans untouched — and
	// the prototype's synthetic cover is exactly that.
	test('no color functions and no gradients', () => {
		expect(
			src.match(
				/\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|(linear|radial|conic|repeating-linear|repeating-radial|repeating-conic)-gradient)\s*\(/gi
			)
		).toBeNull();
	});

	// The (?<![\w-]) / (?![\w-]) fences keep --wired-black from tripping "black".
	test('no chromatic named colors', () => {
		expect(
			src.match(
				/(?<![\w-])(red|green|blue|orange|yellow|purple|pink|gray|grey|black|white|cyan|magenta|teal|navy|olive|maroon|silver|gold|crimson|hotpink)(?![\w-])/gi
			)
		).toBeNull();
	});

	// Derived from tokens.css rather than hand-copied: a hardcoded subset false-reds
	// the legitimate --space-1/4/12/40/48 the design system already defines, and a
	// false red is what gets a guard deleted rather than fixed.
	test('every var(--…) names a token defined in tokens.css', () => {
		const tokensCss = readFileSync(
			join(dirname(fileURLToPath(import.meta.url)), '../../../../../../lib/tokens.css'),
			'utf8'
		);
		const defined = [...tokensCss.matchAll(/^\s*(--[\w-]+)\s*:/gm)].map((m) => m[1]);
		expect(defined.length).toBeGreaterThan(0);

		const used = [...src.matchAll(/var\(\s*(--[\w-]+)/gi)].map((m) => m[1]);
		// Guard the guard: an off-palette rewrite that empties the scan must fail,
		// not pass vacuously.
		expect(used.length).toBeGreaterThan(0);
		for (const t of used) expect(defined).toContain(t);
	});

	// text-shadow / drop-shadow() / transition-property are the synonyms a naive
	// three-regex version misses. The radius scan stops at ; or } so a final
	// declaration with no trailing semicolon can't slip past.
	test('flat by religion: no shadow, no radius other than 0, no transition: all', () => {
		expect(src.match(/box-shadow|text-shadow|drop-shadow\s*\(/gi)).toBeNull();
		const radii = [...src.matchAll(/border-radius\s*:\s*([^;}]+)/gi)].map((m) => m[1].trim());
		expect(radii.length).toBeGreaterThan(0);
		for (const r of radii) expect(r).toBe('0');
		expect(src.match(/transition(-property)?\s*:\s*all/gi)).toBeNull();
	});

	// B.0 progress guard: this route imports nothing from ui/ and must not grow it
	// back. The four remaining importers are all /admin routes (C.8's job).
	test('imports nothing from $lib/components/ui', () => {
		expect(src.match(/\$lib\/components\/ui/g)).toBeNull();
	});

	test('carries no dark: variant and no off-system utility classes', () => {
		expect(src.match(/\bdark:/g)).toBeNull();
		expect(src.match(/rounded-|shadow-|bg-muted|destructive|bg-stone-/g)).toBeNull();
	});

	// The two GSAP tweens, the colored format pill and the local size helper all
	// left with the card layout. formatFileSize moved to editorial-format.ts.
	test('no gsap, no FORMAT_COLORS, no {@html}, no local formatFileSize', () => {
		expect(src.match(/gsap/gi)).toBeNull();
		expect(src.match(/FORMAT_COLORS/g)).toBeNull();
		expect(src.match(/\{@html/g)).toBeNull();
		expect(src.match(/formatFileSize/g)).toBeNull();
		expect(src.match(/bind:this/g)).toBeNull();
	});

	// Decision 1: the chip is hand-rolled because B.9 renders a non-linkable <span>
	// at different metrics. Editing the primitive from a screen story is what the
	// C.3 AC1 discipline forbids.
	test('no StatusTag, and none of the prototype pill chrome', () => {
		expect(src.match(/StatusTag/g)).toBeNull();
		expect(src.match(/border-radius:\s*1920px/g)).toBeNull();
	});

	// Two prototype flourishes AC11 rejects: the 64ch measure leaves the 2px rules
	// visibly overhanging the text, and the small-caps first line is a typographic
	// device the prompt never asks for.
	test('none of the prototype description flourishes', () => {
		expect(src.match(/max-width:\s*64ch/g)).toBeNull();
		expect(src.match(/::first-line/g)).toBeNull();
		expect(src.match(/text-wrap:\s*balance/g)).toBeNull();
	});

	// The 16px base must be written BEFORE the .lead override. The prototype relies
	// on specificity instead, which inverts the moment anyone reorders the file.
	test('the description base rule precedes the lead override', () => {
		const base = src.indexOf('.desc p {');
		const lead = src.indexOf('.desc p.lead {');
		expect(base).toBeGreaterThan(-1);
		expect(lead).toBeGreaterThan(base);
	});

	const mediaBlocks = () =>
		[...src.matchAll(/@media ([^{]+)\{([\s\S]*?)\n\t\}/g)].map((m) => ({
			query: m[1].trim(),
			body: m[2]
		}));

	// Presence is NOT the property that matters here, and pinning it is what let
	// the original bug ship in C.3: a media query adds no specificity, so
	// `.more-tile:nth-child(4n+1)` declared outside one (0,2,1) outranks any
	// `.more-tile::before` reset (0,1,1) a narrower block can write — and `4n + 1`
	// still MATCHES at three columns. The re-declarations were all present and none
	// of them applied: folds sat mid-row with 343 tests green.
	//
	// So assert the STRUCTURE that makes the cascade work: every modulus bounded to
	// its own breakpoint by a min-width, and none of them at the top level.
	test('every column-fold modulus is bounded to its own breakpoint', () => {
		const blocks = mediaBlocks();
		expect(blocks.length).toBeGreaterThan(0);

		const moduli = [...src.matchAll(/nth-child\((\d+)n/g)].map((m) => m[1]);
		expect(moduli.length).toBeGreaterThan(0);

		for (const n of new Set(moduli)) {
			const owners = blocks.filter((b) => b.body.includes(`nth-child(${n}n`));
			expect(owners.length).toBeGreaterThan(0);
			// A bare max-width leaks the modulus down into the narrower bands, which
			// is exactly how a 4-up rule reaches a 3-up row.
			for (const owner of owners) expect(owner.query).toMatch(/min-width:\s*\d+px/);
		}

		// 4n must not reach the 3- or 2-column bands, and 3n must be fenced on BOTH
		// sides.
		const owner = (modulus: string) =>
			blocks.find((b) => b.body.includes(`nth-child(${modulus}`))?.query;
		expect(owner('4n + 1')).toMatch(/min-width:\s*1280px/);
		expect(owner('3n + 1')).toMatch(/min-width:\s*1024px/);
		expect(owner('3n + 1')).toMatch(/max-width:\s*1279px/);

		// Nothing may declare a modulus outside a media block at all.
		const topLevel = src.replace(/@media [^{]+\{[\s\S]*?\n\t\}/g, '');
		expect(topLevel).not.toMatch(/nth-child\(\d+n/);
	});

	test('the fold is painted once and turns off below the two-column breakpoint', () => {
		expect(src).toMatch(/\.more-tile::before\s*\{[^}]*background:\s*var\(--wired-black\)/);

		const twoCol = mediaBlocks().find((b) =>
			/min-width:\s*768px[^)]*\)\s*and\s*\(max-width:\s*1023px/.test(b.query)
		)?.body;
		expect(twoCol).toMatch(/\.more-tile::before\s*\{[^}]*display:\s*none/);

		const mobile = mediaBlocks().find((b) => /max-width:\s*767px/.test(b.query))?.body;
		expect(mobile).toMatch(/\.more-tile::before\s*\{[^}]*display:\s*none/);
	});

	// 100vh must be declared BEFORE 100dvh: on mobile Safari/Chrome 100vh is the
	// large viewport, so the fallback has to come first or the footer sits below
	// the fold on first paint.
	test('declares the 100vh fallback before 100dvh', () => {
		const vh = src.indexOf('min-height: 100vh');
		const dvh = src.indexOf('min-height: 100dvh');
		expect(vh).toBeGreaterThan(-1);
		expect(dvh).toBeGreaterThan(vh);
	});

	// The email must outrank UtilityBar's `.utility-right > :global(*)`, which ties
	// on specificity — a bare `.session-email` would be decided by stylesheet order.
	test('the email opt-out is qualified enough to win', () => {
		expect(src).toMatch(/span\.session-email\s*\{[^}]*text-transform:\s*none/);
		expect(src).toMatch(/span\.session-email\s*\{[^}]*display:\s*none/);
		expect(src.match(/[^n]\.session-email\s*\{/g)).toBeNull();
	});

	// A class passed to <Button>/<Breadcrumb> renders inside THAT component and
	// never receives this route's scoping hash, so all four overrides need
	// :global() to reach it.
	test('the child-component overrides are reached with :global()', () => {
		expect(src).toMatch(/\.cover-stack\s*:global\(\.cta\)/);
		expect(src).toMatch(/\.actions\s*:global\(\.act\)/);
		expect(src).toMatch(/\.crumb-row\s*:global\(\.crumbs\s+\.current\)/);
	});

	// DESIGN.md §8 locks mono at 13px. The ramp must never scale a kicker.
	test('the responsive ramp never rescales the mono kickers', () => {
		expect(src.match(/\.mono-kicker/g)).toBeNull();
	});

	// The reader route is C.5's. Nothing here may import from it or from $lib/readers.
	test('imports only the one $app module the test config aliases', () => {
		const modules = [...src.matchAll(/from '(\$app\/[\w-]+)'/g)].map((m) => m[1]);
		expect([...new Set(modules)].sort()).toEqual(['$app/forms']);
		expect(src.match(/\$lib\/readers/g)).toBeNull();
	});
});

// The load is where AC4 lives. C.3's had no test at all and four behaviours plus
// a vacuous test came out of review because of it. Mocked at the api boundary so
// nothing hits the network.
vi.mock('$lib/server/api', () => ({
	getLibrary: vi.fn(),
	getBook: vi.fn(),
	getReadingProgress: vi.fn(),
	listLibraryBooks: vi.fn()
}));

describe('/libraries/[id]/books/[bookId] — load contract', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(getLibrary).mockResolvedValue({ id: 'lib-1', name: 'Fiction' } as never);
		vi.mocked(getBook).mockResolvedValue(book() as never);
		vi.mocked(getReadingProgress).mockResolvedValue({ position: null, updated_at: null });
		vi.mocked(listLibraryBooks).mockResolvedValue({
			books: [],
			total: 0,
			limit: 24,
			offset: 0
		} as never);
	});

	function callLoad(user: unknown = reader) {
		return (load as never as (e: unknown) => Promise<Record<string, unknown>>)({
			request: new Request('http://localhost/'),
			params: { id: 'lib-1', bookId: 'bk-1' },
			parent: async () => ({ user })
		});
	}

	test('returns the book with its computed cover URL', async () => {
		vi.mocked(getBook).mockResolvedValue(
			book({ cover_path: '/data/covers/exhalation.jpg' }) as never
		);

		const data = await callLoad();
		expect((data.book as DetailBook).coverUrl).toBe('/files/covers/exhalation.jpg');
	});

	test('a book with no cover path gets no cover URL', async () => {
		const data = await callLoad();
		expect((data.book as DetailBook).coverUrl).toBeUndefined();
	});

	test('isAdmin comes from the snake_case flag on the session user', async () => {
		expect((await callLoad(reader)).isAdmin).toBe(false);
		expect((await callLoad(admin)).isAdmin).toBe(true);
	});

	test('an anonymous visitor is redirected to login', async () => {
		await expect(callLoad(null)).rejects.toMatchObject({
			status: 302,
			location: '/login'
		});
	});

	// Library first, then book — the shipped order, preserved.
	test('the 404s still fire, library before book', async () => {
		vi.mocked(getLibrary).mockResolvedValue(null);
		await expect(callLoad()).rejects.toMatchObject({ status: 404 });

		vi.mocked(getLibrary).mockResolvedValue({ id: 'lib-1', name: 'Fiction' } as never);
		vi.mocked(getBook).mockResolvedValue(null);
		await expect(callLoad()).rejects.toMatchObject({ status: 404 });
	});

	test('a missing library short-circuits before the related fetch', async () => {
		vi.mocked(getLibrary).mockResolvedValue(null);
		await expect(callLoad()).rejects.toMatchObject({ status: 404 });
		expect(vi.mocked(listLibraryBooks)).not.toHaveBeenCalled();
	});

	test('progress is passed through as the object the strip reads', async () => {
		vi.mocked(getReadingProgress).mockResolvedValue({
			position: '121',
			updated_at: '2026-08-14 07:00:00'
		});

		const data = await callLoad();
		expect(data.progress).toEqual({ position: '121', updated_at: '2026-08-14 07:00:00' });
	});

	// getReadingProgress swallows a failure into the empty object rather than null,
	// so the page never branches on two different "no progress" shapes.
	test('a failed progress fetch degrades to an unread book, not a crash', async () => {
		vi.mocked(getReadingProgress).mockResolvedValue({ position: null, updated_at: null });

		const data = await callLoad();
		expect(data.progress).toEqual({ position: null, updated_at: null });

		const { container } = renderPage({ progress: data.progress });
		expect(container.querySelector('.progress')?.textContent?.trim()).toBe('Unread');
	});

	// limit 5, not 4: the current book is almost always in its own author's
	// results, so asking for 4 would routinely leave 3 tiles after the filter.
	test('related books are fetched by exact author, five at a time', async () => {
		await callLoad();

		const [, libraryId, params] = vi.mocked(listLibraryBooks).mock.calls.at(-1)!;
		expect(libraryId).toBe('lib-1');
		expect((params as URLSearchParams).get('author')).toBe('Ted Chiang');
		expect((params as URLSearchParams).get('limit')).toBe('5');
	});

	test('related excludes the current book and caps at four', async () => {
		vi.mocked(listLibraryBooks).mockResolvedValue({
			books: [
				related({ id: 'bk-1' }),
				related({ id: 'r1' }),
				related({ id: 'r2' }),
				related({ id: 'r3' }),
				related({ id: 'r4' })
			],
			total: 5,
			limit: 5,
			offset: 0
		} as never);

		const data = await callLoad();
		const ids = (data.related as RelatedBook[]).map((b) => b.id);
		expect(ids).toEqual(['r1', 'r2', 'r3', 'r4']);
	});

	// Five siblings plus the current book would otherwise overflow the four-tile row.
	test('related caps at four even when five siblings come back', async () => {
		vi.mocked(listLibraryBooks).mockResolvedValue({
			books: [
				related({ id: 'r1' }),
				related({ id: 'r2' }),
				related({ id: 'r3' }),
				related({ id: 'r4' }),
				related({ id: 'r5' })
			],
			total: 5,
			limit: 5,
			offset: 0
		} as never);

		expect((await callLoad()).related).toHaveLength(4);
	});

	test('related entries carry their own computed cover URLs', async () => {
		vi.mocked(listLibraryBooks).mockResolvedValue({
			books: [related({ id: 'r1', cover_path: '/data/covers/r1.jpg' })],
			total: 1,
			limit: 5,
			offset: 0
		} as never);

		const data = await callLoad();
		expect((data.related as RelatedBook[])[0].coverUrl).toBe('/files/covers/r1.jpg');
	});

	// A book with no author has no siblings to find, so the request is not made at
	// all rather than made and discarded.
	test('an authorless book skips the related fetch entirely', async () => {
		vi.mocked(getBook).mockResolvedValue(book({ author: undefined }) as never);

		const data = await callLoad();
		expect(data.related).toEqual([]);
		expect(vi.mocked(listLibraryBooks)).not.toHaveBeenCalled();
	});

	// listLibraryBooks swallows failures into an empty result, which is correct
	// here: a failed related fetch omits the module rather than 500ing the page.
	test('a failed related fetch omits the module rather than failing the page', async () => {
		vi.mocked(listLibraryBooks).mockResolvedValue({
			books: [],
			total: 0,
			limit: 24,
			offset: 0
		} as never);

		const data = await callLoad();
		expect(data.related).toEqual([]);
		expect(data.book).toBeTruthy();
	});
});

describe('/libraries/[id]/books/[bookId] — delete action', () => {
	const fetchMock = vi.fn();

	beforeEach(() => {
		vi.clearAllMocks();
		vi.stubGlobal('fetch', fetchMock);
	});

	function callDelete() {
		return (
			actions.delete as never as (e: unknown) => Promise<unknown>
		)({
			request: new Request('http://localhost/', { method: 'POST' }),
			params: { id: 'lib-1', bookId: 'bk-1' }
		});
	}

	// This page IS the deleted book: without the redirect the user lands on a 404
	// of the thing they just removed.
	test('a successful delete redirects to the library grid with a 303', async () => {
		fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

		await expect(callDelete()).rejects.toMatchObject({
			status: 303,
			location: '/libraries/lib-1'
		});
	});

	test('the delete is addressed to the book endpoint with the session cookie', async () => {
		fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
		await callDelete().catch(() => {});

		const [url, init] = fetchMock.mock.calls.at(-1)!;
		expect(String(url)).toContain('/api/books/bk-1');
		expect(init.method).toBe('DELETE');
		expect(init.headers).toHaveProperty('cookie');
	});

	// DELETE /api/books/:id is admin-only; a reader's attempt must surface the
	// API's own message rather than a generic one.
	test('a rejected delete returns the API message as a failure', async () => {
		fetchMock.mockResolvedValue(
			new Response(JSON.stringify({ message: 'Admin only.' }), { status: 403 })
		);

		const result = (await callDelete()) as { status: number; data: { error: string } };
		expect(result.status).toBe(403);
		expect(result.data.error).toBe('Admin only.');
	});

	test('a bodyless failure still yields a usable message', async () => {
		fetchMock.mockResolvedValue(new Response('not json', { status: 500 }));

		const result = (await callDelete()) as { status: number; data: { error: string } };
		expect(result.status).toBe(500);
		expect(result.data.error).toBe('Delete failed.');
	});
});
