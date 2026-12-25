import { EditorSelection, EditorState, Text } from '@codemirror/state';
import { expect, test } from 'vitest';
import { diskChanged, updatedNotice } from './outside';
import { livePreview } from './livePreview';

const text = (s: string) => Text.of(s.split('\n'));
const at = (doc: string, cursor: number) =>
  EditorState.create({ doc, selection: EditorSelection.cursor(cursor) });

test("Neuron's own save, or text it already has, changes nothing", () => {
  expect(diskChanged(at('one', 3), text('one'), 'one')).toBeNull();
});

test('with no unsaved typing the Note reloads in place, the cursor kept where it was in the text', () => {
  const state = at('Hello world\nEnd', 15);
  const { conflict, spec } = diskChanged(
    state,
    text('Hello world\nEnd'),
    'Hello brave world\nEnd',
  )!;
  expect(conflict).toBeNull();
  const next = state.update(spec).state;
  expect(next.doc.toString()).toBe('Hello brave world\nEnd');
  expect(next.selection.main.head).toBe(21);

  const before = at('Hello world', 2);
  expect(
    before.update(diskChanged(before, text('Hello world'), 'Hello world!')!.spec).state.selection
      .main.head,
  ).toBe(2);
});

test('with unsaved typing the disk version takes the Tab and the typing comes back as the conflict', () => {
  const state = at('one mine', 8);
  const { conflict, spec } = diskChanged(state, text('one'), 'one theirs')!;
  expect(conflict).toBe('one mine');
  expect(state.update(spec).state.doc.toString()).toBe('one theirs');
});

test('a Note that gains Frontmatter on disk keeps the cursor in the body, so the next key is not lost', () => {
  const state = EditorState.create({ doc: 'Body', extensions: [livePreview] });
  const next = state.update(diskChanged(state, text('Body'), '---\na: 1\n---\nBody')!.spec).state;
  const typed = next.update(next.replaceSelection('hi'), { userEvent: 'input.type' }).state;
  expect(typed.doc.toString()).toBe('---\na: 1\n---\nhiBody');
});

test('the quiet line names one Note changed elsewhere, and counts several', () => {
  expect(updatedNotice(['Projects/Plan.md'])).toBe('Changed elsewhere: “Plan” is up to date.');
  expect(updatedNotice(['Plan.md', 'Projects/Inbox.md'])).toBe(
    'Changed elsewhere: 2 Notes are up to date.',
  );
  expect(updatedNotice(['Map.excalidraw', 'Sketch.excalidraw'])).toBe(
    'Changed elsewhere: 2 Drawings are up to date.',
  );
  expect(updatedNotice(['Plan.md', 'Map.excalidraw'])).toBe(
    'Changed elsewhere: 2 Notes and Drawings are up to date.',
  );
  expect(updatedNotice(['Plan.todo', 'Chores.todo'])).toBe(
    'Changed elsewhere: 2 Todos are up to date.',
  );
  expect(updatedNotice(['Plan.md', 'Chores.todo'])).toBe(
    'Changed elsewhere: 2 Notes and Todos are up to date.',
  );
  expect(updatedNotice(['Plan.md', 'Map.excalidraw', 'Chores.todo'])).toBe(
    'Changed elsewhere: 3 Notes, Drawings and Todos are up to date.',
  );
});
