import { history, undo } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { describe, expect, test } from 'vitest';
import { livePreview, readMode, toggleReadMode } from './livePreview';
import { noteStates } from './noteStates';
import { findIn, searchInNote, setSearch } from './searchInNote';

const stateOf = (doc: string, selection?: { anchor: number; head?: number }) =>
  EditorState.create({
    doc,
    selection,
    extensions: [livePreview, searchInNote, history()],
  });

const edit = (state: EditorState, insert: string) =>
  state.update({ changes: { from: state.doc.length, insert } }).state;

describe('noteStates', () => {
  test('evicts clean inactive Notes past maxCleanBytes, oldest first, and notifies onEvict', () => {
    const evicted: string[] = [];
    const cache = noteStates({
      maxCleanBytes: 100,
      pinned: () => false,
      dirty: () => false,
      onEvict: (path) => evicted.push(path),
    });

    cache.leave('a.md', stateOf('a'.repeat(60)), 10);
    cache.leave('b.md', stateOf('b'.repeat(40)), 20);
    expect(cache.get('a.md')).toBeDefined();
    expect(cache.get('b.md')).toBeDefined();
    expect(evicted).toEqual([]);

    // Adding a third clean Note pushes clean bytes to 150 > 100: oldest (`a.md`) is evicted.
    cache.leave('c.md', stateOf('c'.repeat(50)), 30);
    expect(cache.get('a.md')).toBeUndefined();
    expect(cache.get('b.md')).toBeDefined();
    expect(cache.get('c.md')).toBeDefined();
    expect(evicted).toEqual(['a.md']);

    // A single clean Note larger than maxCleanBytes is evicted on leave without disturbing smaller recent ones.
    cache.leave('big.md', stateOf('x'.repeat(200)), 40);
    expect(cache.get('big.md')).toBeUndefined();
    expect(cache.get('b.md')).toBeDefined();
    expect(cache.get('c.md')).toBeDefined();
    expect(evicted).toEqual(['a.md', 'big.md']);
  });

  test('never evicts pinned, dirty, or undo/redo-history Notes, however large', () => {
    const pinned = new Set(['pinned.md']);
    const dirty = new Set(['dirty.md']);
    const evicted: string[] = [];
    const cache = noteStates({
      maxCleanBytes: 50,
      pinned: (p) => pinned.has(p),
      dirty: (p) => dirty.has(p),
      onEvict: (p) => evicted.push(p),
    });

    const edited = edit(stateOf('x'.repeat(200)), '!');
    let undone = edit(stateOf('y'.repeat(200)), '!');
    undo({ state: undone, dispatch: (tr) => (undone = undone.update(tr).state) });

    cache.leave('pinned.md', stateOf('p'.repeat(200)), 0);
    cache.leave('dirty.md', stateOf('d'.repeat(200)), 0);
    cache.leave('undo.md', edited, 0);
    cache.leave('redo.md', undone, 0);

    expect(cache.get('pinned.md')).toBeDefined();
    expect(cache.get('dirty.md')).toBeDefined();
    expect(cache.get('undo.md')).toBeDefined();
    expect(cache.get('redo.md')).toBeDefined();
    expect(evicted).toEqual([]);

    // Once unpinned or saved clean (no history), evict() drops it.
    pinned.delete('pinned.md');
    dirty.delete('dirty.md');
    cache.evict();
    expect(cache.get('pinned.md')).toBeUndefined();
    expect(cache.get('dirty.md')).toBeUndefined();
    expect(cache.get('undo.md')).toBeDefined();
    expect(cache.get('redo.md')).toBeDefined();
    expect(evicted).toEqual(['pinned.md', 'dirty.md']);
  });

  test('restores cursor, selection, scroll, Read mode and Search in Note when an evicted Note reloads', () => {
    const cache = noteStates({
      maxCleanBytes: 10,
      pinned: () => false,
      dirty: () => false,
    });

    let state = stateOf('Hello world, this is a longer note for testing.', {
      anchor: 6,
      head: 11,
    });
    state = state.update({ effects: [toggleReadMode.of(null), setSearch.of('note')] }).state;
    cache.leave('big.md', state, 420);
    expect(cache.get('big.md')).toBeUndefined();
    expect(cache.scrollOf('big.md')).toBe(420);

    const { state: restored, scrollTop } = cache.restore(
      'big.md',
      stateOf('Hello world, this is a longer note for testing.'),
    );
    expect(scrollTop).toBe(420);
    expect(restored.selection.main).toMatchObject({ anchor: 6, head: 11 });
    expect(restored.field(readMode)).toBe(true);
    expect(findIn(restored)?.query).toBe('note');
    expect(cache.get('big.md')).toBe(restored);
  });

  test('clamps restored cursor into body when an evicted Note shrank or gained Frontmatter on disk', () => {
    const cache = noteStates({
      maxCleanBytes: 10,
      pinned: () => false,
      dirty: () => false,
    });

    cache.leave('a.md', stateOf('a'.repeat(50), { anchor: 45, head: 48 }), 100);
    const { state: shrunk } = cache.restore('a.md', stateOf('short'));
    expect(shrunk.selection.main).toMatchObject({ anchor: 5, head: 5 });

    cache.leave('b.md', stateOf('b'.repeat(50), { anchor: 2, head: 2 }), 50);
    const withHead = '---\ntags: [one]\n---\nbody text';
    const { state: headed } = cache.restore('b.md', stateOf(withHead));
    expect(headed.selection.main.anchor).toBe('---\ntags: [one]\n---\n'.length);
  });

  test('follows renames, clears Search in Note on evicted Tabs, and prunes closed Tabs', () => {
    const evicted: string[] = [];
    const cache = noteStates({
      maxCleanBytes: 50,
      pinned: () => false,
      dirty: () => false,
      onEvict: (p) => evicted.push(p),
    });

    const searched = stateOf('x'.repeat(100), { anchor: 20 }).update({
      effects: setSearch.of('x'),
    }).state;
    cache.leave('Work/big.md', searched, 300);
    cache.leave('Work/small.md', stateOf('tiny', { anchor: 2 }), 15);
    expect(evicted).toEqual(['Work/big.md']);

    cache.moved('Work', 'Job');
    expect(cache.get('Job/small.md')).toBeDefined();
    expect(cache.scrollOf('Job/small.md')).toBe(15);
    expect(cache.scrollOf('Job/big.md')).toBe(300);

    cache.clearSearch('Job/big.md');
    const { state: restored } = cache.restore('Job/big.md', stateOf('x'.repeat(100)));
    expect(findIn(restored)).toBeNull();
    expect(restored.selection.main.anchor).toBe(20);

    cache.prune(['Job/big.md']);
    expect(cache.get('Job/small.md')).toBeUndefined();
    expect(cache.scrollOf('Job/small.md')).toBe(0);
    expect(evicted).toEqual(['Work/big.md', 'Job/small.md']);
  });

  test('reports evicted document length to onEvict on eviction and prune', () => {
    const evicted: [string, number][] = [];
    const cache = noteStates({
      maxCleanBytes: 50,
      pinned: () => false,
      dirty: () => false,
      onEvict: (path, bytes) => evicted.push([path, bytes]),
    });

    cache.leave('big.md', stateOf('x'.repeat(120)), 0);
    cache.leave('small.md', stateOf('y'.repeat(30)), 0);
    cache.prune([]);
    expect(evicted).toEqual([
      ['big.md', 120],
      ['small.md', 30],
      ['big.md', 0],
    ]);
  });

  test('Tab switch keeps incoming pinned Note cached and active rename preserves scrollTop', () => {
    const visible = new Set<string>(['a.md']);
    const evicted: string[] = [];
    const cache = noteStates({
      maxCleanBytes: 256,
      pinned: (p) => visible.has(p),
      dirty: () => false,
      onEvict: (p) => evicted.push(p),
    });

    // Both A (150 B) and B (150 B) are open; together 300 B > 256 B.
    cache.set('b.md', stateOf('b'.repeat(150)));
    cache.set('a.md', stateOf('a'.repeat(150)));

    // Switch Tab A -> B: B becomes visible BEFORE A's leave() runs.
    visible.clear();
    visible.add('b.md');
    cache.leave('a.md', stateOf('a'.repeat(150)), 42);
    // B must NOT be evicted (it is pinned as incoming visible); A stays within 256 B budget too (150 <= 256).
    expect(cache.get('b.md')).toBeDefined();
    expect(evicted).toEqual([]);

    // Active Note rename B -> C with scrollTop captured before moved(): preserves both state and scrollTop.
    cache.set('b.md', stateOf('b'.repeat(300)), 2000);
    cache.moved('b.md', 'c.md');
    visible.clear();
    visible.add('c.md');
    cache.evict();
    expect(cache.get('c.md')).toBeDefined();
    expect(cache.scrollOf('c.md')).toBe(2000);
  });

  test('restore with readOnly over a non-read Place enables Read mode, and moved overwrites existing destination', () => {
    const cache = noteStates({
      maxCleanBytes: 10,
      pinned: () => false,
      dirty: () => false,
    });

    cache.leave('note.md', stateOf('x'.repeat(50), { anchor: 10 }), 120);
    const { state: archived, scrollTop } = cache.restore('note.md', stateOf('x'.repeat(50)), true);
    expect(archived.field(readMode)).toBe(true);
    expect(scrollTop).toBe(120);

    // moved() overwriting an existing destination replaces its state and scroll cleanly.
    const cache2 = noteStates({
      maxCleanBytes: 500,
      pinned: () => false,
      dirty: () => false,
    });
    cache2.leave('src.md', stateOf('source text'), 90);
    cache2.leave('dst.md', stateOf('old dest'), 10);
    cache2.moved('src.md', 'dst.md');
    expect(cache2.get('src.md')).toBeUndefined();
    expect(cache2.get('dst.md')?.doc.toString()).toBe('source text');
    expect(cache2.scrollOf('dst.md')).toBe(90);
  });
});
