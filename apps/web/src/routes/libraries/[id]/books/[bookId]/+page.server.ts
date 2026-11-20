import path from 'node:path';
import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getBook, getLibrary, getReadingProgress, listLibraryBooks } from '$lib/server/api';
import type { Book } from '@digital-library/shared';

// Local, matching the grid route: api.ts carries no delete helper and this story
// does not add one.
const API_URL = process.env.PUBLIC_API_URL ?? 'http://api:4000';

function coverUrl(book: Book): string | undefined {
  if (!book.cover_path) return undefined;
  return `/files/covers/${path.basename(book.cover_path)}`;
}

export const load: PageServerLoad = async ({ request, params, parent }) => {
  const { user } = await parent();
  if (!user) redirect(302, '/login');

  const cookie = request.headers.get('cookie') ?? '';

  const [library, book, progress] = await Promise.all([
    getLibrary(cookie, params.id),
    getBook(cookie, params.bookId),
    getReadingProgress(cookie, params.bookId),
  ]);

  if (!library) error(404, 'Library not found.');
  if (!book) error(404, 'Book not found.');

  // "More from this author" rides the existing per-library ?author= exact-match
  // filter — no new endpoint, no new repository method. It cannot join the
  // Promise.all above because it needs book.author.
  //
  // limit 5, not 4: the current book is almost always in its own author's results
  // and is filtered out below, so asking for 4 would routinely yield 3 tiles.
  const related = book.author
    ? (
        await listLibraryBooks(
          cookie,
          params.id,
          new URLSearchParams({ author: book.author, limit: '5' })
        )
      ).books
        .filter((b) => b.id !== book.id)
        .slice(0, 4)
        .map((b) => ({ ...b, coverUrl: coverUrl(b) }))
    : [];

  return {
    library,
    book: { ...book, coverUrl: coverUrl(book) },
    progress,
    related,
    // Returned explicitly so the page never reaches for data.user?.is_admin in
    // three places. The flag is snake_case on the user object.
    isAdmin: user.is_admin ?? false,
  };
};

export const actions: Actions = {
  delete: async ({ request, params }) => {
    const cookie = request.headers.get('cookie') ?? '';

    const res = await fetch(`${API_URL}/api/books/${params.bookId}`, {
      method: 'DELETE',
      headers: { cookie },
    });

    if (res.status !== 204) {
      const body = await res.json().catch(() => ({}));
      return fail(res.status, { error: body.message ?? 'Delete failed.' });
    }

    // Mandatory, not decoration: unlike the grid — which deletes a tile and stays
    // put — this page IS the deleted book, so without the redirect the user lands
    // on a 404 of the thing they just removed. redirect() throws, so it sits
    // outside the failure branch and outside any try that would swallow it.
    redirect(303, `/libraries/${params.id}`);
  },
};
