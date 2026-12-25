import { EventEmitter } from 'node:events';
import { expect, test } from 'vitest';
import { chosenFiles, onPageGone } from './chosen';
import type { Copy } from './notebook';

const copy = (path: string): Copy => ({ path, made: '1' });
const photo = { names: ['photo.png'], failed: ['a.md'], copies: [copy('.attachment/photo.png')] };

/** Two pages' choices, and the paths of the copies deleted. */
function setUp() {
  const deleted: string[] = [];
  const files = chosenFiles<string>();
  const discard = async (copies: readonly Copy[]) => {
    deleted.push(...copies.map(({ path }) => path));
  };
  const choose = (page = 'one', made = photo, by = discard) =>
    files.choose(
      page,
      async () => ['/photo.png'],
      async () => made,
      by,
    );
  return { files, deleted, discard, choose };
}

test('files a Task took stay when the page goes', async () => {
  const { files, deleted, choose } = setUp();
  const chosen = await choose();
  expect(chosen).toEqual({ id: expect.any(Number), names: ['photo.png'], failed: ['a.md'] });
  await files.settle('one', chosen!.id, true);
  await files.gone('one');
  expect(deleted).toEqual([]);
});

test('files no Task took lose their copies, once', async () => {
  const { files, deleted, choose } = setUp();
  const { id } = (await choose())!;
  await files.settle('one', id, false);
  await files.gone('one');
  expect(deleted).toEqual(['.attachment/photo.png']);
});

test('a page gone before it says a Task took them loses their copies, and another page does not', async () => {
  const { files, deleted, choose } = setUp();
  const { id } = (await choose())!;
  await choose('two', { ...photo, copies: [copy('.attachment/other.png')] });
  await files.gone('one');
  await files.settle('one', id, true); // too late: the page takes no more changes
  expect(deleted).toEqual(['.attachment/photo.png']);
});

test('a page gone while the copies are made waits for them, and they go', async () => {
  const { files, deleted, discard } = setUp();
  let finish = (_made: typeof photo) => {};
  const answer = files.choose(
    'one',
    async () => ['/photo.png'],
    () => new Promise<typeof photo>((done) => (finish = done)),
    discard,
  );
  await Promise.resolve();
  await Promise.resolve();
  const gone = files.gone('one');
  finish(photo);
  await gone;
  expect(deleted).toEqual(['.attachment/photo.png']);
  expect(await answer).toBeNull();
});

test('a page gone while the dialog is open gets no copies', async () => {
  const { files, discard } = setUp();
  let pick = (_chosen: string[]) => {};
  let made = false;
  const answer = files.choose(
    'one',
    () => new Promise((done) => (pick = done)),
    async () => ((made = true), photo),
    discard,
  );
  await files.gone('one');
  pick(['/photo.png']);
  expect(await answer).toBeNull();
  expect(made).toBe(false);
});

test('two choices of one page are settled apart', async () => {
  const { files, deleted, choose } = setUp();
  const first = (await choose())!;
  const second = (await choose('one', { ...photo, copies: [copy('.attachment/photo 1.png')] }))!;
  await files.settle('one', first.id, false);
  await files.settle('one', second.id, true);
  await files.gone('one');
  expect(deleted).toEqual(['.attachment/photo.png']);
});

/** A window's page as Electron tells of it, whose going `files` hears of as page `one`. */
function setUpPage() {
  const all = setUp();
  const contents = new EventEmitter();
  let going = Promise.resolve();
  onPageGone(contents, () => (going = all.files.gone('one')));
  const reloads = () =>
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  return { ...all, contents, reloads, went: () => going };
}

test('a page that starts to reload, then says a Task took the files, keeps them', async () => {
  const { files, deleted, choose, contents, reloads, went } = setUpPage();
  const { id } = (await choose())!;
  reloads();
  await files.settle('one', id, true); // the old page still runs: its Todo may name them by now
  contents.emit('did-navigate');
  await went();
  expect(deleted).toEqual([]);
});

test('a page that reloads or crashes without saying a Task took the files loses their copies', async () => {
  for (const last of ['did-navigate', 'render-process-gone']) {
    const { deleted, choose, contents, reloads, went } = setUpPage();
    await choose();
    reloads();
    await went();
    expect(deleted).toEqual([]); // it can still say so, and the reload may yet come to nothing
    contents.emit(last);
    await went();
    expect(deleted).toEqual(['.attachment/photo.png']);
  }
});

test('a page gone while copies are being deleted waits for them, as a quit has no later moment', async () => {
  const { files, choose } = setUp();
  let finish = () => {};
  let done = false;
  const slow = () => new Promise<void>((ok) => (finish = ok)).then(() => void (done = true));
  const { id } = (await choose('one', photo, slow))!;
  const settled = files.settle('one', id, false);
  const gone = files.gone('one').then(() => done);
  setTimeout(() => finish());
  expect(await gone).toBe(true);
  await settled;
});
