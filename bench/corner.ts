// Photographs a window's top-left corner as the screen shows it, traffic lights included (a page's own screenshot
// leaves them out), and measures where the Left sidebar's icon and the Tabs sit against the lights, in points.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from './drive.ts';

/** The corner taken, in points from the window's top-left. */
const WIDTH = 140;
const HEIGHT = 44;

/** A BMP as screencapture writes it: its size, and each pixel's red, green and blue. */
function bmp(path: string) {
  const b = readFileSync(path);
  const offset = b.readUInt32LE(10);
  const width = b.readInt32LE(18);
  const rawHeight = b.readInt32LE(22);
  const height = Math.abs(rawHeight);
  const bytes = b.readUInt16LE(28) / 8;
  const stride = Math.ceil((width * bytes) / 4) * 4;
  const at = (x: number, y: number) => {
    const row = rawHeight > 0 ? height - 1 - y : y;
    const i = offset + row * stride + x * bytes;
    return [b[i + 2]!, b[i + 1]!, b[i]!] as const;
  };
  return { width, height, at };
}

type Box = { left: number; right: number; top: number; bottom: number };
type Point = [number, number];

/** Brings the app with `pid` to the front, so its traffic lights are in colour. */
export const front = (pid: number) =>
  execFileSync('osascript', [
    '-e',
    `tell application "System Events" to set frontmost of (first process whose unix id is ${pid}) to true`,
  ]);

/** Sets the front window's size, in points. */
export const resize = (pid: number, width: number, height: number) =>
  execFileSync('osascript', [
    '-e',
    `tell application "System Events" to set size of front window of (first process whose unix id is ${pid}) to {${width}, ${height}}`,
  ]);

/**
 * The lights (their size and gap, from the red and green ones), the Left sidebar icon's drawing, and how far the
 * Left sidebar's content starts below the lights, all in points. Throws when the photograph shows no lights or no icon.
 */
export async function corner(page: Page, zoom: number) {
  const dir = mkdtempSync(join(tmpdir(), 'neuron-corner-'));
  try {
    const [x0, y0] = await page.evaluate<[number, number]>('[window.screenX, window.screenY]');
    const shot = join(dir, 'corner.bmp');
    execFileSync('screencapture', ['-x', '-t', 'bmp', `-R${x0},${y0},${WIDTH},${HEIGHT}`, shot]);
    const img = bmp(shot);
    const s = img.width / WIDTH; // pixels per point
    // The paper: the most common colour.
    const counts = new Map<string, number>();
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++) {
        const k = img.at(x, y).join();
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    const paper = [...counts]
      .sort((a, b) => b[1] - a[1])[0]![0]
      .split(',')
      .map(Number);
    // The lights are the saturated pixels; the icon is grey, far from the paper.
    const lit: Point[] = [];
    const grey: Point[] = [];
    for (let y = Math.round(6 * s); y < Math.round(36 * s); y++)
      for (let x = Math.round(8 * s); x < img.width; x++) {
        const [r, g, b] = img.at(x, y);
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        const far =
          Math.abs(r - paper[0]!) + Math.abs(g - paper[1]!) + Math.abs(b - paper[2]!) > 90;
        if (sat > 60) lit.push([x, y]);
        else if (sat < 20 && far) grey.push([x, y]);
      }
    const box = (ps: Point[], what: string): Box => {
      if (!ps.length) throw new Error(`no ${what} in the window's corner`);
      return {
        left: Math.min(...ps.map((p) => p[0])) / s,
        right: (Math.max(...ps.map((p) => p[0])) + 1) / s,
        top: Math.min(...ps.map((p) => p[1])) / s,
        bottom: (Math.max(...ps.map((p) => p[1])) + 1) / s,
      };
    };
    const lights = box(lit, 'traffic lights (is the window in front?)');
    const where = (test: (r: number, g: number, b: number) => boolean) =>
      lit.filter(([x, y]) => test(...img.at(x, y)));
    const red = box(
      where((r, g, b) => r > g + 60 && r > b + 60),
      'red light',
    );
    const green = box(
      where((r, g, b) => g > r + 40 && g > b + 40),
      'green light',
    );
    // The icon, in the lights' own row past the red light: the Left sidebar's border scales with the Zoom.
    // The Launchbar's first icon comes within the photograph in a narrow window, never this near the lights.
    const pin = box(
      grey.filter(
        ([x, y]) =>
          x / s > red.left &&
          x / s < green.right + 45 &&
          y / s >= lights.top - 4 &&
          y / s <= lights.bottom + 4,
      ),
      'Left sidebar icon',
    );
    // Where the content starts: the Tab list's heading with its margin, from the page's pixels times the Zoom.
    const content =
      (await page.evaluate<number>(
        `(() => {
          const heading = document.querySelector('nav[aria-label="Left sidebar"] > h2');
          return heading.getBoundingClientRect().top - parseFloat(getComputedStyle(heading).marginTop);
        })()`,
      )) *
      (zoom / 100);
    const size = green.right - green.left;
    return {
      /** The lights' own gap. */
      lightGap: (green.left - red.left) / 2 - size,
      /** From the green light's right edge to the icon's drawing. */
      pinGap: pin.left - green.right,
      /** The icon's middle below the lights' middle. */
      pinLow: (pin.top + pin.bottom) / 2 - (lights.top + lights.bottom) / 2,
      /** From the lights' bottom edge to the Left sidebar's content. */
      contentBelow: content - lights.bottom,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
