/** What the scripts a GitHub workflow runs have in common. An error nobody catches ends the step with its message. */
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

process.on('uncaughtException', (error) => end('error', error.message));

const append = (file: string | undefined, text: string) => {
  if (file) appendFileSync(file, text);
};

/** Markdown on the run's page. */
export const summarize = (markdown: string) =>
  append(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);

/** Ends the step with a message on the run's page; only an `error` fails it. */
export function end(kind: 'notice' | 'error', message: string): never {
  const line = message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  console.log(`::${kind}::${line}`);
  summarize(message);
  process.exit(kind === 'error' ? 1 : 0);
}

/** Sets the step's outputs, each on one line. */
export function setOutputs(values: Record<string, string | boolean>) {
  const lines = Object.entries(values).map(([name, value]) => `${name}=${value}\n`);
  console.log(lines.join(''));
  append(process.env.GITHUB_OUTPUT, lines.join(''));
}

export const need = (name: string) =>
  process.env[name] || end('error', `the step did not set ${name}`);

/** Calls GitHub's API. What it throws ends in `(HTTP <status>)` when GitHub refused. */
export function gh(args: string[], input?: string) {
  const { status, stdout, stderr, error } = spawnSync('gh', ['api', ...args], {
    encoding: 'utf8',
    input,
    maxBuffer: 2 ** 28,
  });
  if (status !== 0) throw new Error(`${args.join(' ')}: ${error?.message ?? stderr.trim()}`);
  return stdout.trim() ? JSON.parse(stdout) : undefined;
}
