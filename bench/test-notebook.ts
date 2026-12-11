/** The generated test Notebook of docs/spec.md section 3: 10,000 Notes and 100 Drawings, the same on every run. */

const NOTES = 10_000;
const LARGE = [17, 2025, 4711, 7777, 9001]; // indexes of the Notes that are about 1 MB

const WORDS = (
  'the a of and to in is it that for on with as was at by this from or an be are not have ' +
  'note idea plan meeting draft project review garden river window paper signal pattern ' +
  'budget sketch question answer reading quiet harbour lantern orbit summer winter market ' +
  'system design index launch folder search editor theme thread memory careful simple'
).split(' ');
const TAGS = ['work', 'home', 'reading', 'idea', 'todo', 'work/hiring', 'travel', 'journal'];

/** mulberry32: a tiny seeded PRNG, so the Notebook is the same everywhere. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function* testNotebook(): Generator<{ path: string; content: string }> {
  const random = rng(34);
  const int = (n: number) => Math.floor(random() * n);
  const pick = <T>(list: T[]) => list[int(list.length)];
  const word = () => pick(WORDS);
  const cap = (w: string) => w[0].toUpperCase() + w.slice(1);

  // Folders: a dozen at the top, thinning out to four levels deep. '' is the Notebook root.
  const folders = [''];
  const grow = (parent: string, depth: number) => {
    for (let i = 0, n = depth === 0 ? 12 : int(6 - depth); i < n; i++) {
      const folder = `${parent}${cap(word())} ${cap(word())} ${folders.length}/`;
      folders.push(folder);
      if (depth < 3) grow(folder, depth + 1);
    }
  };
  grow('', 0);

  const titles = Array.from({ length: NOTES }, (_, i) => `${cap(word())} ${word()} ${i}`);

  for (let i = 0; i < NOTES; i++) {
    // Log-normal sizes around 900 bytes of body, so the median Note is about 1 KB.
    const target = LARGE.includes(i)
      ? 1_050_000
      : Math.max(80, Math.round(900 * Math.exp((random() + random() + random() - 1.5) * 1.2)));
    let body = '';
    let sentence = 0;
    while (body.length < target) {
      const parts = Array.from({ length: 6 + int(10) }, word);
      if (random() < 0.2) parts.push(`[[${pick(titles)}]]`);
      if (random() < 0.06) parts.push(`#${pick(TAGS)}`);
      body += cap(parts.join(' ')) + (++sentence % 5 ? '. ' : '.\n\n');
    }
    if (!body.includes('[[')) body += `See [[${pick(titles)}]].\n`;

    const tags = random() < 0.4 ? Array.from({ length: 1 + int(3) }, () => pick(TAGS)) : [];
    // Every 50th Note is a Favourite; decided without the PRNG, so every other byte stays as it was.
    const favourite = i % 50 === 0 ? 'favourite: true\n' : '';
    const frontmatter = tags.length
      ? `---\ncreated: 2026-0${1 + int(9)}-1${int(10)}\ntags:\n${tags.map((t) => `  - ${t}\n`).join('')}${favourite}---\n\n`
      : favourite && `---\n${favourite}---\n\n`;
    const folder = random() < 0.05 ? '' : pick(folders);
    yield { path: `${folder}${titles[i]}.md`, content: frontmatter + body };
  }

  // Drawings come last from a PRNG of their own, so every Note stays as it was.
  const sketch = rng(89);
  for (let i = 0; i < DRAWINGS; i++) {
    const folder = i === 0 ? '' : folders[Math.floor(sketch() * folders.length)];
    const name = i === 0 ? 'Test drawing' : `Sketch ${i}`;
    const elements = Array.from(
      { length: i === 0 ? 1000 : 3 + Math.floor(sketch() * 10) },
      (_, n) => element(n, i),
    );
    const files =
      i === 0 ? { image: { id: 'image', mimeType: 'image/png', dataURL: PNG, created: 0 } } : {};
    const scene = {
      type: 'excalidraw',
      version: 2,
      source: 'neuron-bench',
      elements,
      appState: {},
      files,
    };
    yield { path: `${folder}${name}.excalidraw`, content: JSON.stringify(scene) };
  }
}

const DRAWINGS = 100;
/** Excalidraw's font families (FONT_FAMILY in @excalidraw/excalidraw), every one shipped. */
const FONTS = [1, 2, 3, 5, 6, 7, 8, 9];
const SHAPES = ['rectangle', 'ellipse', 'diamond', 'arrow', 'text'];
/** A 1x1 PNG: the test Drawing's one image. */
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** Element `n` of Drawing `d`, on a grid; the test Drawing's first element is its image. Excalidraw fills in the rest when it loads. */
function element(n: number, d: number) {
  const base = {
    id: `${d}-${n}`,
    seed: n + 1,
    x: (n % 40) * 200,
    y: Math.floor(n / 40) * 120,
    width: 160,
    height: 80,
  };
  if (d === 0 && n === 0)
    return { ...base, type: 'image', fileId: 'image', status: 'saved', scale: [1, 1] };
  const type = SHAPES[n % SHAPES.length];
  if (type === 'arrow')
    return {
      ...base,
      type,
      points: [
        [0, 0],
        [160, 80],
      ],
    };
  if (type === 'text') {
    const text = `Label ${n}`;
    return {
      ...base,
      type,
      text,
      originalText: text,
      fontSize: 20,
      fontFamily: FONTS[Math.floor(n / 5) % FONTS.length],
    };
  }
  return { ...base, type };
}
