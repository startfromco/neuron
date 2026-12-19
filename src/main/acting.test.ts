import { describe, expect, test } from 'vitest';
import type { Listings } from '../shared/changes';
import type { Done, Moved } from '../shared/notebook';
import { actions } from './acting';
import type { NotebookIndex } from './notebook-index';

const NONE: Listings = {
  notebook: { removed: [], put: [] },
  archive: { removed: [], put: [], folder: '.archive' },
  trash: { removed: [], put: [], folder: '.trash' },
};
const renamed: Moved = { from: 'Plan.md', to: 'Goals.md', notes: ['Plan.md'], written: {} };

/** An index whose `moved` answers with `follow`, counting the action's marks begun and ended. */
function indexWith(follow: () => Promise<Listings>) {
  const count = { ended: 0, lost: 0 };
  const index = {
    ownWrites: () =>
      ({
        mark: () => {},
        end: () => void count.ended++,
        again: () => {},
        links: {},
      }) as unknown as ReturnType<NotebookIndex['ownWrites']>,
    moved: follow,
    lostTrack: () => void count.lost++,
  };
  return { index, count };
}

describe('acting', () => {
  test('a rename done but not followed by the index answers as done, the listings to read again', async () => {
    const told: Done[] = [];
    const own = actions<null>((_, done) => told.push(done));
    const { index, count } = indexWith(() => Promise.reject(new Error('Search is locked')));
    const done = await own.act(index, '/nb', null, async () => ({
      moved: [renamed],
      undo: async () => [{ ...renamed, from: 'Goals.md', to: 'Plan.md', notes: ['Goals.md'] }],
    }));
    expect(done).toMatchObject({ moved: [renamed], reread: true });
    expect(done.error).toBeUndefined();
    expect(told).toEqual([done]); // the other windows read theirs again too
    expect(count).toEqual({ ended: 1, lost: 1 }); // the index walks again when next asked
    // The rename happened, so Command+Z still undoes it.
    const { index: next } = indexWith(async () => NONE);
    expect(await own.undo(next, '/nb', null)).toMatchObject({
      moved: [{ from: 'Goals.md', to: 'Plan.md' }],
    });
  });

  test('a rename that failed answers with the reason and keeps no undo', async () => {
    const own = actions<null>(() => {});
    const { index } = indexWith(async () => NONE);
    const done = await own.act(index, '/nb', null, () => Promise.reject(new Error('busy')));
    expect(done).toEqual({ moved: [], listings: NONE, error: 'something went wrong' });
    expect(await own.undo(index, '/nb', null)).toBeNull();
  });
});
