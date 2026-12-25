import { describe, expect, it } from 'vitest';
import { applyAttachments, applyChanges, applyFiles, applySpecial, moveFiles } from './changes';
import type { Folder, Item } from './notebook';

const note = (path: string, modified = 1): Item => ({
  kind: 'note',
  name: path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, ''),
  path,
  modified,
});
const folder = (path: string, ...children: Item[]): Folder => ({
  kind: 'folder',
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  children,
});

describe('applyChanges', () => {
  const start = folder('', folder('Work', note('Work/Plan.md')), note('Ideas.md'));

  it('puts an added Note in its Folder, in Explorer order', () => {
    expect(applyChanges(start, { removed: [], put: [note('Work/Agenda.md')] })).toEqual(
      folder('', folder('Work', note('Work/Agenda.md'), note('Work/Plan.md')), note('Ideas.md')),
    );
  });

  it('takes a removed Note out, and a removed Folder with everything in it', () => {
    expect(applyChanges(start, { removed: ['Ideas.md'], put: [] })).toEqual(
      folder('', folder('Work', note('Work/Plan.md'))),
    );
    expect(applyChanges(start, { removed: ['Work'], put: [] })).toEqual(
      folder('', note('Ideas.md')),
    );
  });

  it('makes the Folders a put item needs that are not listed yet', () => {
    expect(applyChanges(start, { removed: [], put: [note('New/Deep/Thing.md')] })).toEqual(
      folder(
        '',
        folder('New', folder('New/Deep', note('New/Deep/Thing.md'))),
        folder('Work', note('Work/Plan.md')),
        note('Ideas.md'),
      ),
    );
  });

  it('replaces a changed Note where it is', () => {
    expect(applyChanges(start, { removed: [], put: [note('Ideas.md', 2)] })).toEqual(
      folder('', folder('Work', note('Work/Plan.md')), note('Ideas.md', 2)),
    );
  });

  it('moves a Note as a removal from where it was and a put where it is', () => {
    expect(applyChanges(start, { removed: ['Work/Plan.md'], put: [note('Plan.md')] })).toEqual(
      folder('', folder('Work'), note('Ideas.md'), note('Plan.md')),
    );
  });

  it('puts a Folder whole, replacing what was listed under its path', () => {
    const renamed = folder('Done', note('Done/Plan.md'), note('Done/Review.md'));
    expect(applyChanges(start, { removed: ['Work'], put: [renamed] })).toEqual(
      folder('', renamed, note('Ideas.md')),
    );
  });

  it('shares every Folder the changes leave alone, and the whole tree when they change nothing', () => {
    const tree = folder('', folder('A', note('A/1.md')), folder('B', note('B/1.md')));
    const next = applyChanges(tree, { removed: [], put: [note('B/2.md')] });
    expect(next.children[0]).toBe(tree.children[0]);
    expect(next.children[1]).not.toBe(tree.children[1]);
    expect(applyChanges(tree, { removed: [], put: [] })).toBe(tree);
    expect(applyChanges(tree, { removed: ['C/gone.md'], put: [] })).toBe(tree);
  });

  it('applies a batch of 1,000 moves in one pass, looking at each moved Note as often as for 10', () => {
    // A batch move of `count` Notes from Batch to Moved; how often a listed Note's path was read.
    const move = (count: number) => {
      const names = Array.from({ length: count }, (_, i) => `Note ${String(i).padStart(4, '0')}`);
      let reads = 0;
      const counted = (path: string): Item => {
        const made = note(path);
        return {
          ...made,
          get path() {
            reads++;
            return made.path;
          },
        };
      };
      const tree = folder(
        '',
        folder('Batch', ...names.map((name) => counted(`Batch/${name}.md`))),
        folder('Moved'),
        note('Ideas.md'),
      );
      const next = applyChanges(tree, {
        removed: names.toReversed().map((name) => `Batch/${name}.md`),
        put: names.toReversed().map((name) => note(`Moved/${name}.md`)),
      });
      const seen = reads;
      expect(next).toEqual(
        folder(
          '',
          folder('Batch'),
          folder('Moved', ...names.map((name) => note(`Moved/${name}.md`))),
          note('Ideas.md'),
        ),
      );
      return seen / count;
    };
    expect(move(1000)).toBe(move(10));
  });

  it('puts a Folder whole over what was put under it before, and keeps what is put under it after', () => {
    expect(
      applyChanges(start, {
        removed: [],
        put: [note('Work/Old.md'), folder('Work', note('Work/Plan.md')), note('Work/New.md')],
      }),
    ).toEqual(
      folder('', folder('Work', note('Work/New.md'), note('Work/Plan.md')), note('Ideas.md')),
    );
  });

  it('leaves the root listed when asked to remove it', () => {
    expect(applyChanges(start, { removed: [''], put: [] })).toBe(start);
  });
});

describe('applySpecial', () => {
  const trash = folder('.trash', note('.trash/Old.md'));

  it('makes the Special folder when the first item goes into it', () => {
    expect(
      applySpecial(null, { folder: '.trash', removed: [], put: [note('.trash/Work/Plan.md')] }),
    ).toEqual(folder('.trash', folder('.trash/Work', note('.trash/Work/Plan.md'))));
  });

  it('leaves no Special folder when it is removed, or when nothing goes into one not there', () => {
    expect(applySpecial(trash, { folder: '.trash', removed: ['.trash'], put: [] })).toBeNull();
    expect(
      applySpecial(null, { folder: '.trash', removed: ['.trash/Old.md'], put: [] }),
    ).toBeNull();
  });

  it('changes what is in it as applyChanges does, and keeps it when nothing changes', () => {
    expect(
      applySpecial(trash, {
        folder: '.trash',
        removed: ['.trash/Old.md'],
        put: [note('.trash/New.md')],
      }),
    ).toEqual(folder('.trash', note('.trash/New.md')));
    expect(applySpecial(trash, { folder: '.trash', removed: [], put: [] })).toBe(trash);
  });

  it('takes a Special folder put whole as it is', () => {
    const whole = folder('.trash', note('.trash/A.md'));
    expect(applySpecial(trash, { folder: '.trash', removed: [], put: [whole] })).toEqual(whole);
    expect(applySpecial(null, { folder: '.trash', removed: [], put: [whole] })).toEqual(whole);
  });
});

describe('Attachments added or deleted', () => {
  const photo = note('.attachment/photo.png');
  const lease = note('Papers/lease.pdf');
  const changes = { folder: '.attachment', removed: ['.attachment/old.png'], put: [photo, lease] };

  it('join the files and leave them, each once', () => {
    const files = { root: '/nb', files: ['.attachment/old.png', 'Papers/lease.pdf'] };
    expect(applyFiles(files, changes)).toEqual({
      root: '/nb',
      files: ['Papers/lease.pdf', '.attachment/photo.png'],
    });
  });

  it('that the files have already, or never had, leave them as they are', () => {
    const files = { root: '/nb', files: ['Papers/lease.pdf', '.attachment/photo.png'] };
    expect(applyFiles(files, changes)).toBe(files);
  });

  it('take the place of listed files of the same name that are gone, and keep those that are not', () => {
    const files = { root: '/nb', files: ['Trip/Photo.png', 'Papers/lease.pdf', 'b/other.png'] };
    expect(applyFiles(files, { ...changes, removed: [], put: [photo] }).files).toEqual([
      'Papers/lease.pdf',
      'b/other.png',
      '.attachment/photo.png',
    ]);
    const kept = { ...changes, removed: [], put: [photo], alike: ['Trip/Photo.png'] };
    expect(applyFiles(files, kept).files).toContain('Trip/Photo.png');
  });

  it('go along with a Folder Neuron moved', () => {
    const files = { root: '/nb', files: ['Trip/photo.png', 'Trip 2/a.png'] };
    expect(moveFiles(files, [{ from: 'Trip', to: 'Old/Trip' }]).files).toEqual([
      'Old/Trip/photo.png',
      'Trip 2/a.png',
    ]);
    expect(moveFiles(files, [{ from: 'Ideas.md', to: 'Trash/Ideas.md' }])).toBe(files);
    expect(moveFiles(files, [{ from: 'Elsewhere', to: 'Old/Elsewhere' }])).toBe(files);
    // In a hidden Trash no Embed finds them; undone, they are where they were.
    expect(moveFiles(files, [{ from: 'Trip', to: '.trash/Trip' }])).toBe(files);
    expect(moveFiles(files, [{ from: '.trash/Trip', to: 'Trip' }])).toBe(files);
  });

  it('go along with a Folder named as a Note is', () => {
    const files = { root: '/nb', files: ['Trip.md/photo.png'] };
    expect(moveFiles(files, [{ from: 'Trip.md', to: 'Old/Trip.md' }]).files).toEqual([
      'Old/Trip.md/photo.png',
    ]);
  });

  it('go along with moves in order, one starting where an earlier one ended', () => {
    const files = { root: '/nb', files: ['Trip.md/photo.png', 'b/a.png'] };
    const moves = [
      { from: 'Old', to: 'Older' }, // before anything is there
      { from: 'Trip.md', to: 'Old/Trip.md' },
      { from: 'b', to: 'Trip.md' },
      { from: 'Old', to: 'Done' },
    ];
    expect(moveFiles(files, moves).files).toEqual(['Done/Trip.md/photo.png', 'Trip.md/a.png']);
    const back = [
      { from: 'b', to: 'c' },
      { from: 'c', to: 'b' },
    ];
    expect(moveFiles(files, back)).toBe(files);
  });

  it('show in the attachment folder, one used elsewhere left out', () => {
    const tree = applyAttachments(null, changes);
    expect(tree).toMatchObject({ name: '.attachment', path: '.attachment', children: [photo] });
    expect(applyAttachments(null, { ...changes, put: [lease] })).toBeNull();
    expect(applyAttachments(tree, { ...changes, removed: [photo.path], put: [] })).toMatchObject({
      children: [],
    });
  });

  it('show at the top when the attachment folder is the Notebook itself', () => {
    const tree = applyAttachments(null, { folder: '', removed: [], put: [note('photo.png')] });
    expect(tree?.children.map((item) => item.path)).toEqual(['photo.png']);
  });
});
