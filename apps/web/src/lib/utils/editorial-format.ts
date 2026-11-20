import type { Book, BookFormat, Library } from '@digital-library/shared';

/**
 * Editorial formatting for the library picker's mono metadata.
 *
 * Every string returned here is AUTHOR-CASED: MonoKicker uppercases in CSS, so
 * the DOM keeps real casing for screen readers. Never .toUpperCase() here.
 */

/** Values of 100+ are printed whole — a fixed-width slice would render "27" for 127. */
export function pad2(n: number): string {
  return n < 10 && n >= 0 ? `0${n}` : String(n);
}

export function collectionCountLabel(count = 0): string {
  return `${pad2(count)} ${count === 1 ? 'Collection' : 'Collections'}`;
}

/**
 * Book counts are deliberately NOT zero-padded, unlike readers and collections —
 * the design prompt is inconsistent on purpose (`127 BOOKS`, but `02 READERS`).
 */
export function bookCountLabel(count = 0): string {
  return `${count} ${count === 1 ? 'Book' : 'Books'}`;
}

export function readerCountLabel(count = 0): string {
  return `${pad2(count)} ${count === 1 ? 'Reader' : 'Readers'}`;
}

// Short and boring on purpose: a longer list starts making editorial judgements
// about which words carry meaning, which is not a job for a string helper.
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'the', 'of', 'or', 'for', 'to', 'in', 'on', 'with'
]);

// Strips only LEADING/TRAILING punctuation, so "Sci-fi," keeps its hyphen and
// "Luigi's" keeps its apostrophe.
function stripEdgePunctuation(word: string): string {
  return word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/**
 * Editorial kickers the prompt specifies verbatim (09-library-picker.md seed table).
 * Derivation cannot produce these — `REFERENCE · TECHNICAL` appears on a library with
 * no description at all, and the AC explicitly allows hard-coding per library for v1.
 * Keyed by exact library name; anything absent falls through to derivation, so an
 * unrecognised or renamed library degrades quietly instead of rendering nothing.
 */
const VIBE_TAG_OVERRIDES = new Map<string, string>([
  ['The Garage Shelf', 'Fiction · Philosophy · Manuals'],
  ['Comics', 'Graphic novels · Series'],
  ['Reference', 'Reference · Technical'],
  ["Luigi's Work Library", 'Client work · Decks']
]);

/**
 * The row kicker: a hard-coded editorial tag where one is specified, else the first
 * three content words of the description, else the library NAME. The prompt says
 * "derived from the description", but its own seed data gives a description-less
 * library a kicker, and DESIGN.md §7 wants every row to carry one — so derivation
 * alone cannot produce the specified output.
 */
export function vibeTag(library: Pick<Library, 'name' | 'description'>): string {
  const name = library.name.trim();
  const override = VIBE_TAG_OVERRIDES.get(name);
  if (override) return override;

  const description = library.description?.trim() ?? '';
  const source = description || name;

  const words = source
    .split(/\s+/)
    .map(stripEdgePunctuation)
    .filter((word) => word && !STOP_WORDS.has(word.toLowerCase()))
    .slice(0, 3);

  // A source of pure punctuation or pure stop-words yields nothing usable, and so
  // does a whitespace-only name — both would render an empty <span>. The literal is
  // the last resort behind the trimmed name, so the return is never the empty string.
  return words.join(' · ') || name || 'Collection';
}

/**
 * SQLite's datetime('now') emits 'YYYY-MM-DD HH:MM:SS' — no `T`, no `Z`. V8
 * parses that shape as LOCAL time, silently skewing every relative label by the
 * host's UTC offset, so it is stamped as UTC before parsing. Inputs that already
 * carry a timezone designator are left alone.
 */
function parseTimestamp(value: string): Date | null {
  const trimmed = value.trim();
  // Fractional seconds are matched too: datetime('now') does not emit them today,
  // but a switch to strftime('…%f') would otherwise fall through to V8's LOCAL-time
  // parse — silently skewing every label by the host offset, with no error.
  const isNakedSqlStamp = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(trimmed);
  const date = new Date(isNakedSqlStamp ? `${trimmed.replace(' ', 'T')}Z` : trimmed);
  return Number.isNaN(date.getTime()) ? null : date;
}

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

/**
 * Author-cased relative time. `now` is injectable so tests are deterministic —
 * components must never reach for Date.now() themselves.
 *
 * Returns null for a null/undefined/unparseable input; the caller omits the line
 * rather than rendering "Invalid Date".
 */
export function relative(
  iso: string | null | undefined,
  now: Date | number = new Date()
): string | null {
  if (!iso) return null;
  const then = parseTimestamp(iso);
  if (!then) return null;

  const seconds = (new Date(now).getTime() - then.getTime()) / 1000;
  // A future stamp (clock skew) reads as "just now" rather than a negative count.
  if (seconds < 60) return 'just now';

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return plural(minutes, 'minute');

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, 'hour');

  const days = Math.floor(hours / 24);
  if (days < 2) return 'yesterday';
  if (days < 7) return plural(days, 'day');
  // Weeks stop at 30 days rather than 35, so "5 weeks ago" is not silently
  // unreachable; months clamp at 11 so 364 days reads as months, never the
  // "12 months ago" that should have been a year.
  if (days < 30) return plural(Math.floor(days / 7), 'week');
  if (days < 365) return plural(Math.min(11, Math.floor(days / 30)), 'month');
  return plural(Math.floor(days / 365), 'year');
}

// ---- Book metadata (library grid) ----

/**
 * Formats whose stored position is a page NUMBER. EPUB stores an opaque CFI,
 * which carries no fraction of the whole and so can never yield a percentage.
 */
const PAGE_BASED_FORMATS = new Set<string>(['pdf', 'cbz', 'cbr', 'images']);

type ProgressInput = Pick<Book, 'format' | 'page_count'> & {
  progress_position: string | null;
};

/**
 * `unread` and `reading` carry no number at all — `reading` is the degraded arm
 * for an EPUB CFI, a comic with no page_count, or an unparseable position.
 */
type ProgressState =
  | { kind: 'unread' }
  | { kind: 'reading' }
  | { kind: 'finished' }
  | { kind: 'percent'; pct: number };

/**
 * The single source both progressLabel and progressPercent read, so the printed
 * label and the width of the rail beside it can never disagree (Epic 03 C.4 AC3).
 *
 * Parsed strictly here rather than through pdfUtils' parseStoredPage, which
 * defaults to 1 and therefore cannot tell an unparseable position (a CFI) from
 * page one — the distinction this whole function turns on.
 */
function progressState(book: ProgressInput): ProgressState {
  const position = book.progress_position?.trim() ?? '';
  if (!position) return { kind: 'unread' };

  const pageCount = book.page_count;
  const countable =
    typeof pageCount === 'number' && Number.isFinite(pageCount) && pageCount > 0;

  if (!PAGE_BASED_FORMATS.has(book.format) || !countable || !/^\d+$/.test(position)) {
    return { kind: 'reading' };
  }

  // Pages are 1-based, so a stored '0' (or '000') is degenerate, not page zero.
  // Without this it reaches the pct <= 0 clamp below and claims `Reading · 1%`.
  const parsed = Number(position);
  if (parsed < 1) return { kind: 'reading' };

  const page = Math.min(parsed, pageCount);
  if (page >= pageCount) return { kind: 'finished' };

  // Page 1 of 288 rounds to 0% and page 287 of 288 rounds to 100% — both
  // contradict the word beside them, so the ends are clamped rather than shown.
  const pct = Math.round((page / pageCount) * 100);
  if (pct <= 0) return { kind: 'percent', pct: 1 };
  if (pct >= 100) return { kind: 'percent', pct: 99 };
  return { kind: 'percent', pct };
}

/**
 * The tile's reading indicator, degraded per format because the data behind it is
 * uneven: books.page_count is populated for PDF only until Epic 04 D.1 lands comic
 * page counts, at which point comics start reading `Reading · NN%` for free.
 */
export function progressLabel(book: ProgressInput): string {
  const state = progressState(book);
  switch (state.kind) {
    case 'unread':
      return 'Unread';
    case 'reading':
      return 'Reading';
    case 'finished':
      return 'Finished';
    default:
      return `Reading · ${state.pct}%`;
  }
}

/**
 * The number behind the book-detail progress rail, or null when no percentage is
 * derivable. null means "render no rail at all", never a zero-width one — an
 * unfillable rail reads as a book barely started.
 */
export function progressPercent(book: ProgressInput): number | null {
  const state = progressState(book);
  switch (state.kind) {
    case 'unread':
    case 'reading':
      return null;
    case 'finished':
      return 100;
    default:
      return state.pct;
  }
}

/**
 * The uppercase initialisms are NOT a break with the author-cased convention —
 * EPUB, PDF, CBZ and CBR are their real casing. `Images` is a word, so it is
 * title-cased and left for MonoKicker's CSS to shout.
 */
const FORMAT_LABELS: Record<BookFormat, string> = {
  epub: 'EPUB',
  pdf: 'PDF',
  cbz: 'CBZ',
  cbr: 'CBR',
  images: 'Images'
};

export function formatLabel(format: BookFormat): string {
  return FORMAT_LABELS[format] ?? format;
}

/**
 * The leading 4-digit year of a publication date, or null for anything else
 * ('n.d.', an empty string, a missing value). The caller omits the ` · YEAR`
 * half rather than printing a placeholder.
 */
export function publicationYear(published_at?: string): string | null {
  const match = /^\s*(\d{4})(?!\d)/.exec(published_at ?? '');
  // '0000' is a null-date sentinel in several metadata sources, not a year.
  return match && match[1] !== '0000' ? match[1] : null;
}

/**
 * The metadata list's FILE SIZE value, or null when there is nothing worth
 * printing — the caller omits the row rather than rendering `NaN KB`. Zero is
 * null too: a zero-byte book is a broken import, not a fact.
 *
 * Binary divisors with decimal suffixes are preserved deliberately from the route
 * helper this replaces; correcting them to KiB/MiB would silently re-label every
 * book on the shelf.
 */
export function fileSizeLabel(bytes?: number | null): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return null;

  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  // The GB tier is new: the shipped helper had no third branch and printed
  // `3072.0 MB` for a 3 GiB file.
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}
