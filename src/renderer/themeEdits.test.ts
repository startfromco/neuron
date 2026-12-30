import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ThemeEdit } from '../shared/themeFile';
import { themeEdits } from './themeEdits';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const file = (list: Record<string, string>) =>
  `${JSON.stringify({ version: 1, dark: list }, null, 2)}\n`;
const edit = (role: 'canvas' | 'text', colour: string): ThemeEdit => ({
  name: 'Mine',
  scheme: 'dark',
  role,
  colour,
});
/** Lets an answered save reach the window. */
const settle = () => vi.advanceTimersByTimeAsync(0);

/** The Theme file `Mine` with a black canvas, and saves that wait until a test answers them. */
function setup() {
  const saves: {
    colour: string | null;
    ok: (files: Record<string, string>) => void;
    fail: () => void;
  }[] = [];
  const window = { files: { Mine: file({ canvas: '#000000' }) } as Record<string, string> };
  const refused = vi.fn<(error: unknown) => void>();
  const edits = themeEdits(window.files, {
    save: ({ colour }) =>
      new Promise((ok, no) => saves.push({ colour, ok, fail: () => no(new Error('read-only')) })),
    show: (files) => (window.files = files),
    refused,
  });
  return { edits, saves, window, refused };
}

test('a drag through several colours shows each at once and makes one save, once it rests', () => {
  const { edits, saves, window } = setup();
  for (const colour of ['#111111', '#222222', '#333333']) {
    edits.change(edit('canvas', colour));
    expect(window.files).toEqual({ Mine: file({ canvas: colour }) });
    vi.advanceTimersByTime(200);
  }
  expect(saves).toEqual([]);
  vi.advanceTimersByTime(50);
  expect(saves.map((s) => s.colour)).toEqual(['#333333']);
  vi.advanceTimersByTime(5000);
  expect(saves).toHaveLength(1);
});

test('the answer to an earlier save never puts an older colour back', async () => {
  const { edits, saves, window } = setup();
  edits.change(edit('canvas', '#111111'));
  vi.advanceTimersByTime(250);
  edits.change(edit('canvas', '#222222'));
  saves[0]!.ok({ Mine: file({ canvas: '#111111' }) });
  await settle();
  expect(window.files).toEqual({ Mine: file({ canvas: '#222222' }) });
  vi.advanceTimersByTime(250);
  saves[1]!.ok({ Mine: file({ canvas: '#222222' }) });
  await settle();
  expect(window.files).toEqual({ Mine: file({ canvas: '#222222' }) });
});

test('a refused save says so and lets go of its colour, so the window shows the file again', async () => {
  const { edits, saves, window, refused } = setup();
  edits.change(edit('canvas', '#111111'));
  vi.advanceTimersByTime(250);
  saves[0]!.fail();
  await settle();
  expect(refused).toHaveBeenCalledExactlyOnceWith(new Error('read-only'));
  expect(window.files).toEqual({ Mine: file({ canvas: '#000000' }) });
});

test('a refused save leaves a newer colour on screen, still to be saved', async () => {
  const { edits, saves, window } = setup();
  edits.change(edit('canvas', '#111111'));
  vi.advanceTimersByTime(250);
  edits.change(edit('canvas', '#222222'));
  saves[0]!.fail();
  await settle();
  expect(window.files).toEqual({ Mine: file({ canvas: '#222222' }) });
  vi.advanceTimersByTime(250);
  expect(saves.map((s) => s.colour)).toEqual(['#111111', '#222222']);
});

test('files changed by another app show at once, under a colour not yet saved', async () => {
  const { edits, saves, window } = setup();
  edits.loaded({ Mine: file({ canvas: '#444444' }), Other: file({}) });
  expect(window.files).toEqual({ Mine: file({ canvas: '#444444' }), Other: file({}) });
  edits.change(edit('canvas', '#111111'));
  edits.loaded({ Mine: file({ canvas: '#444444', text: '#eeeeee' }) });
  expect(window.files).toEqual({ Mine: file({ canvas: '#111111', text: '#eeeeee' }) });
  edits.loaded({}); // the file removed: nothing to show the colour on
  expect(window.files).toEqual({});
  vi.advanceTimersByTime(250);
  saves[0]!.ok({ Mine: file({ canvas: '#111111' }) });
  await settle();
  edits.loaded({ Mine: file({ canvas: '#555555' }) });
  expect(window.files).toEqual({ Mine: file({ canvas: '#555555' }) });
});

test('closing saves a colour still resting, and waits for every save to be answered', async () => {
  const { edits, saves } = setup();
  edits.change(edit('canvas', '#111111'));
  vi.advanceTimersByTime(250);
  edits.change(edit('text', '#222222'));
  let closed = false;
  void edits.flush().then(() => (closed = true));
  expect(saves.map((s) => s.colour)).toEqual(['#111111', '#222222']); // neither is sent twice
  saves[1]!.ok({ Mine: file({ canvas: '#111111', text: '#222222' }) });
  await settle();
  expect(closed).toBe(false);
  saves[0]!.fail(); // a refused colour holds nothing up
  await settle();
  expect(closed).toBe(true);
  await vi.advanceTimersByTimeAsync(5000);
  expect(saves).toHaveLength(2);
});

test('a save refused while closing is told, and its colour kept until a later save takes it', async () => {
  const { edits, saves, window, refused } = setup();
  edits.change(edit('canvas', '#111111'));
  const closed = edits.close();
  saves[0]!.fail();
  expect(await closed).toBe(false);
  expect(refused).toHaveBeenCalledOnce();
  expect(window.files).toEqual({ Mine: file({ canvas: '#111111' }) });
  edits.reopen(); // Cancel
  const again = edits.close();
  expect(saves.map((s) => s.colour)).toEqual(['#111111', '#111111']);
  saves[1]!.ok({ Mine: file({ canvas: '#111111' }) });
  expect(await again).toBe(true);
});

test('a save already out is refused as closing starts: that is told too', async () => {
  const { edits, saves } = setup();
  edits.change(edit('canvas', '#111111'));
  vi.advanceTimersByTime(250);
  const closed = edits.close();
  saves[0]!.fail();
  expect(await closed).toBe(false);
});

test('a colour changed while closing waits for its saves is saved before the window goes', async () => {
  const { edits, saves, window } = setup();
  edits.change(edit('canvas', '#111111'));
  const closed = edits.close();
  edits.change(edit('text', '#222222'));
  expect(window.files).toEqual({ Mine: file({ canvas: '#111111', text: '#222222' }) });
  saves[0]!.ok({ Mine: file({ canvas: '#111111' }) });
  await settle();
  expect(saves.map((s) => s.colour)).toEqual(['#111111', '#222222']);
  saves[1]!.ok({ Mine: file({ canvas: '#111111', text: '#222222' }) });
  expect(await closed).toBe(true);
});

test('a colour changed while closing is kept on Cancel, beside the one that was refused', async () => {
  const { edits, saves, window } = setup();
  edits.change(edit('canvas', '#111111'));
  const closed = edits.close();
  edits.change(edit('text', '#222222'));
  saves[0]!.fail();
  await settle();
  saves[1]!.fail();
  expect(await closed).toBe(false);
  edits.reopen(); // Cancel
  expect(window.files).toEqual({ Mine: file({ canvas: '#111111', text: '#222222' }) });
});

test('a colour changed once closing has saved everything waits: it is sent only if closing is cancelled', async () => {
  const { edits, saves, window } = setup();
  expect(await edits.close()).toBe(true);
  edits.change(edit('canvas', '#111111')); // sent now, it could reach the next Notebook
  await vi.advanceTimersByTimeAsync(5000);
  expect(saves).toEqual([]);
  expect(window.files).toEqual({ Mine: file({ canvas: '#111111' }) });
  edits.reopen();
  expect(saves.map((s) => s.colour)).toEqual(['#111111']);
});

test('a colour and the vibrant one of the same role, changed at once, are both shown and both saved', () => {
  const window = { files: { Mine: file({}) } as Record<string, string> };
  const save = vi.fn<(edit: ThemeEdit) => Promise<Record<string, string>>>(
    () => new Promise(() => {}),
  );
  const edits = themeEdits(window.files, {
    save,
    show: (files) => (window.files = files),
    refused: () => {},
  });
  const plain = { name: 'Mine', scheme: 'dark', role: 'accent', colour: '#111111' } as const;
  const vibrant = { ...plain, colour: '#eeaa11', vibrant: true } as const;
  edits.change(plain);
  edits.change(vibrant);
  expect(JSON.parse(window.files.Mine!)).toEqual({
    version: 1,
    dark: { accent: '#111111' },
    vibrant: { dark: { accent: '#eeaa11' } },
  });
  vi.advanceTimersByTime(250);
  expect(save.mock.calls).toEqual([[plain], [vibrant]]);
});
