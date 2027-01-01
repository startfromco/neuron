import { expect, test } from 'vitest';
import { findUpdate } from './update';

const REPO = 'startfromco/neuron';
const API = `https://api.github.com/repos/${REPO}/releases`;

type Published = { tag_name: string; draft?: boolean };

const reply = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), { status });

/** GitHub with `list` published, in that order, and `latest` as its latest release; pages as GitHub does. */
const github = (list: Published[], latest?: string) => async (asked: string | URL | Request) => {
  const url = new URL(String(asked));
  if (url.href === `${API}/latest`)
    return latest ? reply(200, { tag_name: latest })() : reply(404, { message: 'Not Found' })();
  expect(url.origin + url.pathname).toBe(API);
  const size = Math.min(Number(url.searchParams.get('per_page') ?? 30), 100);
  return reply(200, list.slice(0, size))();
};
const tags = (...names: string[]) => names.map((tag_name) => ({ tag_name, draft: false }));
const offered = async (current: string, ...args: Parameters<typeof github>) =>
  (await findUpdate(current, REPO, github(...args)))?.version ?? null;

test('a Release is offered only a newer Release', async () => {
  const list = tags('1.48.0-pre.20270122.3', '1.47.0');
  expect(await offered('1.46.7', list, '1.47.0')).toBe('1.47.0');
  expect(await offered('1.9.0', list, '1.10.0')).toBe('1.10.0');
  expect(await offered('1.47.0', list, '1.47.0')).toBeNull();
  expect(await offered('1.47.1', list, '1.47.0')).toBeNull();
  // Should a Pre-release ever be marked latest by mistake.
  expect(await offered('1.47.0', list, '1.48.0-pre.20270122.3')).toBeNull();
});

test('a Pre-release is offered the newest of either kind, whatever order they are listed in', async () => {
  const current = '1.47.0-pre.20270115.12';
  expect(await offered(current, tags(current, '1.47.0'))).toBe('1.47.0');
  expect(await offered(current, tags('1.47.0', '1.48.0-pre.20270122.3', current))).toBe(
    '1.48.0-pre.20270122.3',
  );
  expect(await offered(current, tags(current, '1.46.9', '1.47.0-pre.20270108.30'))).toBeNull();
  expect(await offered('1.47.0-pre.20270115.9', tags('1.47.0-pre.20270115.9', current))).toBe(
    current,
  );
  expect(await offered(current, [])).toBeNull();
});

test('a draft is never offered', async () => {
  const list = [{ tag_name: '1.48.0', draft: true }, ...tags('1.47.0')];
  expect(await offered('1.47.0-pre.20270115.12', list)).toBe('1.47.0');
});

test('odd tags are ignored', async () => {
  const odd = ['nightly', 'v1.49.0', '1.49', '1.49.0-beta.1'];
  expect(await offered('1.47.0-pre.20270115.12', tags(...odd, '1.47.0'))).toBe('1.47.0');
  for (const tag of odd) expect(await offered('1.47.0', [], tag)).toBeNull();
});

test('a newer version is found when many others were published after it', async () => {
  const older = Array.from({ length: 99 }, (_, run) => `1.46.0-pre.20270101.${run + 1}`);
  expect(await offered('1.47.0-pre.20270115.12', tags(...older, '1.47.0'))).toBe('1.47.0');
});

test('the command is for the version running, not the one offered', async () => {
  const fetch = github(tags('1.47.0'), '1.47.0');
  expect(await findUpdate('1.47.0-pre.20270115.12', REPO, fetch)).toEqual({
    version: '1.47.0',
    command: 'brew upgrade --cask neuron@pre',
  });
  expect(await findUpdate('1.46.7', REPO, fetch)).toEqual({
    version: '1.47.0',
    command: 'brew upgrade --cask neuron',
  });
});

test.each(['1.46.7', '1.47.0-pre.20270115.12'])(
  'a failed, offline or slow check on %s gives nothing',
  async (current) => {
    expect(await findUpdate(current, REPO, reply(404, { message: 'Not Found' }))).toBeNull();
    expect(await findUpdate(current, REPO, reply(200, { nothing: true }))).toBeNull();
    const offline = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await findUpdate(current, REPO, offline)).toBeNull();
    // Never answers until aborted, as a hung connection would.
    const hung = (_: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)),
      );
    expect(await findUpdate(current, REPO, hung, 10)).toBeNull();
  },
);
