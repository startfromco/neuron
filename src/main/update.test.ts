import { expect, test } from 'vitest';
import { latestRelease, newer } from './update';

test('newer compares plain version numbers part by part', () => {
  expect(newer('0.2.0', '0.10.0')).toBe(true);
  expect(newer('1.0.0', '1.0.1')).toBe(true);
  expect(newer('1.0', '1.0.1')).toBe(true);
  expect(newer('1.0.1', '1.0.1')).toBe(false);
  expect(newer('1.2.0', '1.1.9')).toBe(false);
  expect(newer('1.0.0', 'v1.1.0')).toBe(true);
  expect(newer('1.0.0', 'nightly')).toBe(false);
});

const reply = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), { status });

test('latestRelease asks GitHub for the repo’s latest release and returns a newer version', async () => {
  let asked = '';
  const fetch = async (url: string | URL | Request) => {
    asked = String(url);
    return reply(200, { tag_name: '0.2.0' })();
  };
  expect(await latestRelease('0.1.0', 'startfromco/neuron', fetch)).toBe('0.2.0');
  expect(asked).toBe('https://api.github.com/repos/startfromco/neuron/releases/latest');
  expect(await latestRelease('0.2.0', 'startfromco/neuron', fetch)).toBeNull();
});

test('a failed, offline or slow check gives nothing', async () => {
  const repo = 'startfromco/neuron';
  expect(await latestRelease('0.1.0', repo, reply(404, { message: 'Not Found' }))).toBeNull();
  expect(await latestRelease('0.1.0', repo, reply(200, { nothing: true }))).toBeNull();
  const offline = async () => {
    throw new TypeError('fetch failed');
  };
  expect(await latestRelease('0.1.0', repo, offline)).toBeNull();
  // Never answers until aborted, as a hung connection would.
  const hung = (_: unknown, init?: RequestInit) =>
    new Promise<Response>((_, reject) =>
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)),
    );
  expect(await latestRelease('0.1.0', repo, hung, 10)).toBeNull();
});
