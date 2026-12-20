import { expect, test } from 'vitest';
import { lightsFrom, TRAFFIC_LIGHTS } from './window';

const ZOOMS = Array.from({ length: 16 }, (_, i) => (50 + i * 10) / 100);

// What Chromium hands the page: the area in points, divided by the Zoom and rounded out to whole pixels.
const enclosing = (x: number, height: number, zoom: number) => ({
  x: Math.floor(x / zoom),
  height: Math.ceil(height / zoom),
});

test('the lights come back exactly at 100% Zoom or less', () => {
  for (let x = 60; x <= 120; x++)
    for (let height = 30; height <= 60; height++)
      for (const zoom of ZOOMS.filter((z) => z <= 1))
        expect(lightsFrom(enclosing(x, height, zoom), zoom)).toEqual({
          right: x - TRAFFIC_LIGHTS.x,
          middle: height / 2,
          bottom: height - TRAFFIC_LIGHTS.y,
        });
});

test('the lights come back to within a point above 100% Zoom', () => {
  for (let x = 60; x <= 120; x++)
    for (let height = 30; height <= 60; height++)
      for (const zoom of ZOOMS.filter((z) => z > 1)) {
        const lights = lightsFrom(enclosing(x, height, zoom), zoom);
        expect(Math.abs(lights.right - (x - TRAFFIC_LIGHTS.x))).toBeLessThanOrEqual(1);
        expect(Math.abs(lights.bottom - (height - TRAFFIC_LIGHTS.y))).toBeLessThanOrEqual(1);
      }
});

test('macOS 26 lights at 100% Zoom', () => {
  expect(lightsFrom({ x: 92, height: 42 }, 1)).toEqual({ right: 76, middle: 21, bottom: 28 });
});
