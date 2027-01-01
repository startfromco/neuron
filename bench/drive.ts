// Drives the packaged app over DevTools for the regression net: launch, one handle per window, quit.
import { spawn, type ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const APP = resolve('out/Neuron-darwin-arm64/Neuron.app/Contents/MacOS/Neuron');
export const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Runs in every page, before the app's own code: records the outside changes the window is told
 * about, so a check can tell Neuron's own save was never taken for one, and what each message held.
 */
const RECORDER = `(() => {
  if (window.net) return;
  window.net = { outside: [] };
  window.neuron?.onOutsideChanges((c) =>
    window.net.outside.push({ changed: c.changed, removed: c.removed, moved: c.moved, keys: Object.keys(c) }));
})()`;

type Target = { id: string; type: string; webSocketDebuggerUrl: string };
export type Mods = { meta?: boolean; shift?: boolean; alt?: boolean; ctrl?: boolean };

/** One window's page. */
export type Page = Awaited<ReturnType<typeof connect>>;

async function connect(target: Target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => {
    socket.onopen = ok;
    socket.onerror = fail;
  });
  let id = 0;
  const waiting = new Map<number, (v: any) => void>();
  socket.onmessage = (e) => {
    const msg = JSON.parse(String(e.data));
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
  };
  const send = (method: string, params: object = {}) =>
    new Promise<any>((ok) => {
      waiting.set(++id, ok);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async <T = any>(expression: string): Promise<T> => {
    const { result, error } = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (error) throw new Error(error.message);
    if (result.exceptionDetails)
      throw new Error(
        (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
          .split('\n')[0]
          .replace(/^Error: /, ''),
      );
    return result.result.value as T;
  };
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: RECORDER });
  await evaluate(RECORDER);
  const modifiers = ({ alt, ctrl, meta, shift }: Mods) =>
    (alt ? 1 : 0) | (ctrl ? 2 : 0) | (meta ? 4 : 0) | (shift ? 8 : 0);
  const page = {
    id: target.id,
    send,
    evaluate,
    /** Polls `expression` until it is truthy and returns its value; throws after `ms` naming `what`. */
    async until<T = any>(expression: string, what = expression, ms = 4000): Promise<T> {
      const end = Date.now() + ms;
      for (;;) {
        const value = await evaluate<T>(
          `(() => { try { const v = ${expression}; return v instanceof Node ? true : v; } catch { return null; } })()`,
        );
        if (value) return value;
        if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
        await sleep(25);
      }
    },
    /** A keydown at the focused element, as the bench sends Shortcuts. */
    key: (key: string, { meta = false, shift = false, alt = false, ctrl = false }: Mods = {}) =>
      evaluate(
        `void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, metaKey: ${meta}, shiftKey: ${shift}, altKey: ${alt}, ctrlKey: ${ctrl}, bubbles: true, cancelable: true }))`,
      ),
    /** A real key press through the window's input, for the Editor's own keys. */
    async press(key: string, code: number, mods: Mods = {}) {
      const common = { key, code: key, windowsVirtualKeyCode: code, modifiers: modifiers(mods) };
      await send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        ...common,
        text: key === 'Enter' ? '\r' : undefined,
      });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
    },
    /** Types `text` into the focused field or Editor, as the keyboard's text input does. */
    type: (text: string) => send('Input.insertText', { text }),
    /** Sets an input's value as typing does, so React sees it. */
    fill: (selector: string, text: string) =>
      evaluate(`(() => {
        const field = document.querySelector(${JSON.stringify(selector)});
        if (!field) throw new Error('no field ' + ${JSON.stringify(selector)});
        field.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(text)});
        field.dispatchEvent(new Event('input', { bubbles: true }));
      })()`),
    /** Clicks the `nth` (from 0) element `selector` finds whose text is `text`, if given. */
    click: (
      selector: string,
      { text, nth = 0, ...mods }: Mods & { text?: string; nth?: number } = {},
    ) =>
      evaluate(`(() => {
        const text = ${JSON.stringify(text ?? null)};
        const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
          .filter((el) => text === null || el.textContent.trim() === text)[${nth}];
        if (!el) throw new Error('nothing to click at ' + ${JSON.stringify(selector)} + (text ? ' with ' + text : ''));
        const mods = { metaKey: ${!!mods.meta}, shiftKey: ${!!mods.shift}, altKey: ${!!mods.alt}, ctrlKey: ${!!mods.ctrl} };
        for (const type of ['mousedown', 'mouseup', 'click'])
          el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...mods }));
      })()`),
    async shot(path: string) {
      const { result } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path, Buffer.from(result.data, 'base64'));
    },
    close: () => socket.close(),
  };
  return page;
}

export type App = Awaited<ReturnType<typeof launch>>;

const running = new Set<ChildProcess>();
// On any exit, a crash included: an app left running logs into a closed pipe and shows an EPIPE dialog.
process.on('exit', () => {
  for (const child of running) child.kill('SIGKILL');
});

/**
 * Launches the packaged app on `notebook` (none: the Notebooks the support folder had open) and
 * waits until its first window is usable. `support` keeps this run's app state apart from every other.
 */
export async function launch({
  notebook,
  support,
  args = [],
  env = {},
  app: executable = APP,
  usableMs = 15000,
}: {
  notebook?: string;
  support: string;
  /** More for the command line, such as a macOS default for this run alone. */
  args?: readonly string[];
  /** Environment variables for this run alone. */
  env?: Record<string, string>;
  /** Another copy of the app's executable. */
  app?: string;
  /** How long the first window may take to be usable. */
  usableMs?: number;
}) {
  const child = spawn(
    executable,
    [
      ...(notebook ? [notebook] : []),
      `--user-data-dir=${support}`,
      '--remote-debugging-port=0',
      // Someone at the Mac may cover the window: it goes on drawing, or each mouse event sent waits for a frame.
      '--disable-backgrounding-occluded-windows',
      ...args,
    ],
    { env: { ...process.env, ...env, NEURON_BENCH: '1' } },
  );
  running.add(child);
  let output = '';
  const usable = new Promise<void>((ok) =>
    child.stdout!.on('data', (d: Buffer) => {
      output += d.toString();
      if (output.includes('neuron:usable')) ok();
    }),
  );
  const timeout = (ms: number, what: string) =>
    sleep(ms).then(() => Promise.reject(new Error(`the app was not ${what} after ${ms} ms`)));
  const late = timeout(usableMs, 'usable');
  const started = new Promise<string>((ok, fail) => {
    child.stderr!.on('data', (d: Buffer) => {
      const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(d.toString());
      if (m) ok(m[1]!);
    });
    child.on('exit', () => fail(new Error('the app quit before it started')));
  });
  const port = await Promise.race([started, late]);
  const exited = new Promise<void>((ok) => child.on('exit', () => ok()));
  const targets = async () =>
    ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Target[]).filter(
      (t) => t.type === 'page',
    );
  const pages = new Map<string, Page>();
  await Promise.race([usable, late]);
  const app = {
    pid: child.pid!,
    /** Everything the app printed so far, as `neuron:<signal>` lines with NEURON_BENCH set. */
    output: () => output,
    /** A handle per window, waiting until there are `count`. */
    async pages(count = 1): Promise<Page[]> {
      const end = Date.now() + 10000;
      let found: Target[] = [];
      while ((found = await targets()).length < count) {
        if (Date.now() > end) throw new Error(`${found.length} windows, not ${count}`);
        await sleep(50);
      }
      for (const t of found) if (!pages.has(t.id)) pages.set(t.id, await connect(t));
      return found.map((t) => pages.get(t.id)!);
    },
    /** Quits as Command+Q does, so every Note and the window's state are saved; killed after 10 s. */
    async quit() {
      for (const page of pages.values()) page.close();
      if (child.exitCode === null) child.kill('SIGTERM');
      await Promise.race([exited, sleep(10000)]);
      child.kill('SIGKILL');
      running.delete(child);
    },
  };
  const [page] = await app.pages();
  await page!.until(
    `document.querySelector('[role=tree], .onboarding') !== null`,
    'the Explorer',
    10000,
  );
  return Object.assign(app, { page: page! });
}
