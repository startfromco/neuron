/** The traffic lights' margins from the window's left and top edges, in points, inside the 40px Launchbar. */
export const TRAFFIC_LIGHTS = { x: 16, y: 14 };

/** Where the traffic lights are, in points from the window's top-left corner. */
export type Lights = {
  /** The green light's right edge. */
  right: number;
  /** The middle of the lights' row. */
  middle: number;
  /** The lights' bottom edge. */
  bottom: number;
};

/** macOS 26's 14pt lights, 9pt apart, for a window that does not say where its lights are. */
export const STOCK_LIGHTS: Lights = { right: 76, middle: 21, bottom: 28 };

/**
 * The lights, from the window controls overlay's title bar area: it starts one margin past the green light and is
 * as tall as the lights with a margin above and below. The page gets that area in its own pixels, the points
 * divided by `zoom` and rounded out to whole pixels (x down, height up), so the points come back exactly at
 * `zoom` 1 or less and to within a point above it.
 */
export function lightsFrom(area: { x: number; height: number }, zoom: number): Lights {
  const x = Math.ceil(area.x * zoom - 1e-6);
  const height = Math.floor(area.height * zoom + 1e-6);
  return {
    right: x - TRAFFIC_LIGHTS.x,
    middle: height / 2,
    bottom: height - TRAFFIC_LIGHTS.y,
  };
}
