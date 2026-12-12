// Drives the packaged app's Editor with real key events over DevTools: list and code block keys, then
// a screenshot of every markdown style. Usage: node --experimental-strip-types bench/editor-e2e.ts [shots dir]
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { explorerState } from '../src/main/explorer-state.ts';

const app = resolve('out/Neuron-darwin-arm64/Neuron.app/Contents/MacOS/Neuron');
const shots = resolve(process.argv[2] ?? join(tmpdir(), 'neuron-editor-shots'));
mkdirSync(shots, { recursive: true });
const support = mkdtempSync(join(tmpdir(), 'neuron-e2e-support-'));
const notebook = mkdtempSync(join(tmpdir(), 'neuron-e2e-'));
writeFileSync(join(notebook, 'Keys.md'), '');
await explorerState(support, notebook).saveTabs({ tabs: ['Keys.md'], selected: 'Keys.md' });

const child = spawn(app, [notebook, `--user-data-dir=${support}`, '--remote-debugging-port=0'], {
  env: { ...process.env, NEURON_BENCH: '1' },
});
// On any exit, a crash included: an app left running logs into a closed pipe and shows an EPIPE dialog.
process.on('exit', () => {
  child.kill('SIGKILL');
  rmSync(notebook, { recursive: true, force: true });
  rmSync(support, { recursive: true, force: true });
});
const usable = new Promise<void>((ok) =>
  child.stdout.on('data', (d: Buffer) => d.toString().includes('neuron:usable') && ok()),
);
const port = await new Promise<string>((ok) =>
  child.stderr.on('data', (d: Buffer) => {
    const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(d.toString());
    if (m) ok(m[1]!);
  }),
);
await usable;
const pages = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
  type: string;
  webSocketDebuggerUrl: string;
}[];
const socket = new WebSocket(pages.find((p) => p.type === 'page')!.webSocketDebuggerUrl);
await new Promise((ok) => (socket.onopen = ok));
let id = 0;
const waiting = new Map<number, (v: any) => void>();
socket.onmessage = (e) => {
  const msg = JSON.parse(String(e.data));
  waiting.get(msg.id)?.(msg);
};
const send = (method: string, params: object = {}) =>
  new Promise<any>((ok) => {
    waiting.set(++id, ok);
    socket.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression: string) => {
  const { result } = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
};
const VIEW = `document.querySelector('.editor .cm-content').cmTile.root.view`;
await evaluate(
  `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: '1', metaKey: true, bubbles: true, cancelable: true }))`,
);
await evaluate(`new Promise((ok) => { const t = setInterval(() => {
  if (document.querySelector('.editor [data-note]')) { clearInterval(t); ok(); } }, 20); })`);

const KEYS: Record<string, [string, number, string?]> = {
  Enter: ['Enter', 13, '\r'],
  Tab: ['Tab', 9],
  Backspace: ['Backspace', 8],
  ArrowDown: ['ArrowDown', 40],
  ArrowUp: ['ArrowUp', 38],
  ArrowRight: ['ArrowRight', 39],
  End: ['End', 35],
};
/** Presses a named key (Shift-Tab for shift) or types each character of plain text. */
async function press(input: string) {
  const [mod, name] = input.startsWith('Shift-') ? [8, input.slice(6)] : [0, input];
  const key = KEYS[name];
  if (key) {
    const [k, code, text] = key;
    const common = { key: k, code: k, windowsVirtualKeyCode: code, modifiers: mod };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...common, text });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
    return;
  }
  for (const ch of input) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
  }
}
/** Sets the Note's text with the cursor at `|`, focused. */
const start = (text: string, at = text.indexOf('|')) =>
  evaluate(`(() => { const v = ${VIEW}; const t = ${JSON.stringify(text)}, at = ${at};
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: at < 0 ? t : t.slice(0, at) + t.slice(at + 1) },
      selection: { anchor: Math.max(at, 0) } }); v.focus(); })()`);
/** The Note's text with `|` at the cursor, or FOCUS LOST when the editor lost focus. */
const now = () =>
  evaluate(`new Promise((ok) => requestAnimationFrame(() => { const v = ${VIEW};
    const at = v.state.selection.main.head, d = v.state.doc.toString();
    ok((v.hasFocus ? '' : 'FOCUS LOST ') + d.slice(0, at) + '|' + d.slice(at)); }))`);

const cases: [string, string, string[], string][] = [
  ['Enter continues a bullet', '- one|', ['Enter'], '- one\n- |'],
  ['Enter continues a number', '1. one|', ['Enter'], '1. one\n2. |'],
  ['Enter continues a task', '- [x] one|', ['Enter'], '- [x] one\n- [ ] |'],
  ['Enter continues a quote', '> one|', ['Enter'], '> one\n> |'],
  ['Enter on an empty item ends the list', '- one\n- |', ['Enter'], '- one\n|'],
  ['Enter on an empty nested item moves it out', '- one\n  - |', ['Enter'], '- one\n- |'],
  ['Tab indents a bullet', '- one\n- |', ['Tab'], '- one\n  - |'],
  ['Tab indents a number', '1. one\n2. |', ['Tab'], '1. one\n   1. |'],
  ['Tab indents a task', '- [ ] one\n- [ ] |', ['Tab'], '- [ ] one\n  - [ ] |'],
  ['Shift-Tab outdents', '- one\n  - |', ['Shift-Tab'], '- one\n- |'],
  ['Tab in a paragraph indents, focus stays', 'a|', ['Tab'], 'a\t|'],
  [
    'typing a fence, code, a closing fence steps out',
    '|',
    ['```', 'Enter', 'code', 'Enter', '```', 'Enter', 'after'],
    '```\ncode\n```\nafter|',
  ],
  [
    'Enter on a closing fence at the end steps out',
    '```js\ncode\n```|',
    ['Enter', 'after'],
    '```js\ncode\n```\nafter|',
  ],
  [
    'Down from the last line of a code block at the end steps out',
    '```\ncode|\n```',
    ['ArrowDown', 'ArrowDown', 'x'],
    '```\ncode\n```\nx|',
  ],
  ['Enter after an opening fence closes it', '```ts|', ['Enter', 'x'], '```ts\nx|\n```'],
  ['Tab keeps numbers counting', '1. a\n2. b|\n3. c', ['Tab'], '1. a\n   1. b|\n2. c'],
  ['Shift-Tab on a nested number', '1. a\n   1. b|', ['Shift-Tab'], '1. a\n2. b|'],
  ['Backspace on an empty bullet drops its mark', '- one\n- |', ['Backspace'], '- one\n|'],
];

let failed = 0;
for (const [name, from, keys, want] of cases) {
  await start(from);
  for (const k of keys) await press(k);
  const got = await now();
  const ok = got === want;
  failed += ok ? 0 : 1;
  console.log(
    `${ok ? 'pass' : 'FAIL'}  ${name}${ok ? '' : `\n      want ${JSON.stringify(want)}\n      got  ${JSON.stringify(got)}`}`,
  );
}

/** How far a wrapped list line's second row starts from its text (0 when it hangs), on line 2. */
const hang = () =>
  evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => { const v = ${VIEW};
    const line = v.state.doc.line(2);
    const start = line.from + /^[ \\t]*(?:[-*+]|\\d+[.)])[ \\t]+(?:\\[[ xX]\\][ \\t]+)?/.exec(line.text)[0].length;
    const a = v.coordsAtPos(start, 1);
    let p = start;
    while (p < line.to && v.coordsAtPos(p, 1).top < a.bottom - 1) p++;
    ok(p >= line.to ? 'no wrap' : Math.round(v.coordsAtPos(p, 1).left - a.left) || 0); })))`); // || 0: -0 doesn't cross the protocol
const LONG = 'wrap '.repeat(80).trim();
for (const [name, item] of [
  ['bullet', `- ${LONG}`],
  ['nested bullet', `  - ${LONG}`],
  ['number', `1. ${LONG}`],
  ['nested number', `   1. ${LONG}`],
  ['task', `- [ ] ${LONG}`],
  ['done task', `- [x] ${LONG}`],
  ['tab-nested bullet', `\t- ${LONG}`],
])
  for (const on of [false, true]) {
    const text = `- x\n${item}`;
    await start(text, on ? text.length : -1);
    const got = await hang();
    const ok = got === 0;
    failed += ok ? 0 : 1;
    cases.push([name, '', [], '']);
    console.log(
      `${ok ? 'pass' : 'FAIL'}  Wrapped ${name} hangs under its text, cursor ${on ? 'on' : 'off'} it${ok ? '' : `: off by ${got}`}`,
    );
  }

/** Every style the Editor renders, one screenshot with the cursor at the top, then on each block. */
const EVERY = `# Heading 1
## Heading 2
### Heading 3
#### Heading 4
Paragraph with **bold**, *italic*, ~~struck~~, ==highlit==, \`code\` and #tag.
Links: [[Keys]], [[Missing|shown]], [md](Keys.md), https://example.com

- bullet
  - nested bullet
1. first
2. second
   1. nested number
- [ ] task
- [x] done task
- a bullet long enough to wrap onto a second row, which should start under its text and not under the bullet itself

> a quote
> [!note] a callout

\`\`\`ts
const x: number = 1; // comment
\`\`\`

    indented code

---

| a | b |
| - | - |
| 1 | **2** |

Footnote[^1].

[^1]: the note
Last line`;
const shot = async (name: string) => {
  await evaluate(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
  const { result } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(shots, `${name}.png`), Buffer.from(result.data, 'base64'));
};
await start(EVERY, -1);
await shot('00-rendered');
const lines = EVERY.split('\n');
for (const n of [1, 8, 10, 14, 16, 20, 27, 31]) {
  const at = lines.slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0);
  await start(EVERY.slice(0, at) + '|' + EVERY.slice(at), at);
  await shot(`line-${String(n).padStart(2, '0')}`);
}
await evaluate(`${VIEW}.scrollDOM.closest('.editor').scrollTo(0, 99999)`);
await shot('99-bottom');

console.log(
  `${failed ? 'FAIL' : 'pass'}  ${cases.length - failed}/${cases.length}; screenshots in ${shots}`,
);
socket.close();
process.exit(failed ? 1 : 0); // the app's helpers keep stdio open otherwise
