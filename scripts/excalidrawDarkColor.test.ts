import { afterEach, describe, expect, test } from 'vitest';
import { DARK_COLOR_RUNTIME } from './excalidrawDarkColor';

const { darkModeRgb, darkModeColor, setDarkCanvas, darkModeImage, clearDarkImages } = new Function(
  `${DARK_COLOR_RUNTIME}
return {
  darkModeRgb: __neuronDarkRgb,
  darkModeColor: __neuronDarkColor,
  setDarkCanvas: __neuronSetDarkCanvas,
  darkModeImage: __neuronDarkImage,
  clearDarkImages: __neuronClearDarkImages,
};`,
)() as {
  darkModeRgb: (r: number, g: number, b: number) => [number, number, number];
  darkModeColor: (color: string) => string;
  setDarkCanvas: (ctx: CanvasRenderingContext2D, dark: boolean) => CanvasRenderingContext2D;
  darkModeImage: (
    img: HTMLImageElement,
    targetW?: number,
    targetH?: number,
  ) => HTMLImageElement | HTMLCanvasElement;
  clearDarkImages: () => void;
};

describe('darkModeRgb (W3C invert(0.93) hue-rotate(180deg))', () => {
  test('matches exact W3C filter matrix outputs for neutral and primary colours', () => {
    expect(darkModeRgb(255, 255, 255)).toEqual([18, 18, 18]); // #ffffff -> #121212
    expect(darkModeRgb(0, 0, 0)).toEqual([237, 237, 237]); // #000000 -> #ededed
    expect(darkModeRgb(30, 30, 30)).toEqual([211, 211, 211]); // #1e1e1e -> #d3d3d3
    expect(darkModeRgb(255, 0, 0)).toEqual([255, 144, 144]); // pure red
    expect(darkModeRgb(0, 255, 0)).toEqual([0, 143, 0]); // pure green
    expect(darkModeRgb(0, 0, 255)).toEqual([206, 206, 255]); // pure blue
    expect(darkModeRgb(53, 48, 196)).toEqual([180, 176, 255]); // Excalidraw dark --color-selection
    expect(darkModeRgb(221, 221, 221)).toEqual([47, 47, 47]); // Excalidraw bold grid
    expect(darkModeRgb(229, 229, 229)).toEqual([40, 40, 40]); // Excalidraw regular grid
  });
});

describe('darkModeColor', () => {
  test('transforms hex formats (3, 4, 6, 8 digits) while preserving alpha', () => {
    expect(darkModeColor('#fff')).toBe('rgb(18, 18, 18)');
    expect(darkModeColor('#000')).toBe('rgb(237, 237, 237)');
    expect(darkModeColor('#1e1e1e')).toBe('rgb(211, 211, 211)');
    expect(darkModeColor('#FF0000')).toBe('rgb(255, 144, 144)');
    expect(darkModeColor('#0008')).toBe(`rgba(237, 237, 237, ${0x88 / 255})`);
    expect(darkModeColor('#ffffff88')).toBe(`rgba(18, 18, 18, ${0x88 / 255})`);
    expect(darkModeColor('#00000000')).toBe('rgba(237, 237, 237, 0)');
  });

  test('transforms rgb/rgba including comma, space/slash, leading-dot alpha, and percentages', () => {
    expect(darkModeColor('rgb(0, 0, 255)')).toBe('rgb(206, 206, 255)');
    expect(darkModeColor('rgba(0, 0, 0, .05)')).toBe('rgba(237, 237, 237, 0.05)');
    expect(darkModeColor('rgba(0, 0, 200, 0.04)')).toBe('rgba(212, 212, 255, 0.04)');
    expect(darkModeColor('rgb(255 0 0 / 50%)')).toBe('rgba(255, 144, 144, 0.5)');
    expect(darkModeColor('rgb(100%, 0%, 0%)')).toBe('rgb(255, 144, 144)');
  });

  test('transforms hsl/hsla colours including rad, grad, and turn angle units', () => {
    expect(darkModeColor('hsl(0, 100%, 50%)')).toBe('rgb(255, 144, 144)');
    expect(darkModeColor('hsla(120, 100%, 50%, 0.5)')).toBe('rgba(0, 143, 0, 0.5)');
    expect(darkModeColor('hsl(240 100% 50% / 25%)')).toBe('rgba(206, 206, 255, 0.25)');
    expect(darkModeColor(`hsl(${(2 * Math.PI) / 3}rad, 100%, 50%)`)).toBe('rgb(0, 143, 0)');
    expect(darkModeColor('hsl(266.6667grad, 100%, 50%)')).toBe('rgb(206, 206, 255)');
    expect(darkModeColor('hsl(0.333333turn, 100%, 50%)')).toBe('rgb(0, 143, 0)');
  });

  test('evicts cache cleanly past 2,048 unique colours and keeps producing accurate results', () => {
    for (let i = 0; i < 2100; i++) {
      const hex = `#${i.toString(16).padStart(6, '0')}`;
      expect(darkModeColor(hex)).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
    }
    expect(darkModeColor('#ffffff')).toBe('rgb(18, 18, 18)');
    expect(darkModeColor('#000000')).toBe('rgb(237, 237, 237)');
  });

  test('handles named colours, transparent, and unparseable values safely', () => {
    expect(darkModeColor('transparent')).toBe('transparent');
    expect(darkModeColor('TRANSPARENT')).toBe('transparent');
    expect(darkModeColor('')).toBe('');
    expect(darkModeColor('none')).toBe('none');
    expect(darkModeColor('white')).toBe('rgb(18, 18, 18)');
    expect(darkModeColor('black')).toBe('rgb(237, 237, 237)');
    expect(darkModeColor('red')).toBe('rgb(255, 144, 144)');
    expect(darkModeColor('not-a-color')).toBe('not-a-color');
  });
});

describe('setDarkCanvas context interceptor', () => {
  test('transforms fillStyle and strokeStyle in dark Appearance, passes through in light and for non-strings', () => {
    class FakeCtx {
      #fill: unknown = '#000000';
      #stroke: unknown = '#000000';
      get fillStyle() {
        return this.#fill;
      }
      set fillStyle(v: unknown) {
        this.#fill = v;
      }
      get strokeStyle() {
        return this.#stroke;
      }
      set strokeStyle(v: unknown) {
        this.#stroke = v;
      }
    }

    const ctx = new FakeCtx();
    setDarkCanvas(ctx as unknown as CanvasRenderingContext2D, true);
    ctx.fillStyle = '#1e1e1e';
    ctx.strokeStyle = 'rgba(0, 0, 0, .05)';
    expect(ctx.fillStyle).toBe('rgb(211, 211, 211)');
    expect(ctx.strokeStyle).toBe('rgba(237, 237, 237, 0.05)');

    // Non-string values (e.g. CanvasGradient) pass through untouched.
    const gradient = { kind: 'gradient' };
    ctx.fillStyle = gradient;
    expect(ctx.fillStyle).toBe(gradient);

    // Switching back to light disables transformation without reinstalling descriptors.
    setDarkCanvas(ctx as unknown as CanvasRenderingContext2D, false);
    ctx.fillStyle = '#1e1e1e';
    ctx.strokeStyle = '#ff0000';
    expect(ctx.fillStyle).toBe('#1e1e1e');
    expect(ctx.strokeStyle).toBe('#ff0000');

    // Transparent stays transparent in dark Appearance (preserves Neuron Theme canvas background).
    setDarkCanvas(ctx as unknown as CanvasRenderingContext2D, true);
    ctx.fillStyle = 'transparent';
    expect(ctx.fillStyle).toBe('transparent');
  });

  test('marks documentElement.dataset.neuronDarkCanvas so CSS filter:none activates only when patched', () => {
    const prevDoc = globalThis.document;
    const dataset: Record<string, string> = {};
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { documentElement: { dataset } },
    });
    try {
      class FakeCtx {
        #fill = '#000';
        #stroke = '#000';
        get fillStyle() {
          return this.#fill;
        }
        set fillStyle(v: string) {
          this.#fill = v;
        }
        get strokeStyle() {
          return this.#stroke;
        }
        set strokeStyle(v: string) {
          this.#stroke = v;
        }
      }
      setDarkCanvas(new FakeCtx() as unknown as CanvasRenderingContext2D, true);
      expect(dataset.neuronDarkCanvas).toBe('1');
    } finally {
      Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDoc });
    }
  });
});

describe('darkModeImage and clearDarkImages', () => {
  const prevDoc = globalThis.document;
  afterEach(() => {
    clearDarkImages();
    Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDoc });
  });

  type FakeImageCanvas = {
    width: number;
    height: number;
    drawnArgs: unknown[];
    pixels: Uint8ClampedArray;
    getContext: () => {
      drawImage: (...args: unknown[]) => void;
      getImageData: (x: number, y: number, w: number, h: number) => { data: Uint8ClampedArray };
      putImageData: (id: { data: Uint8ClampedArray }) => void;
    };
  };

  function installFakeCanvasDoc() {
    const created: FakeImageCanvas[] = [];
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        createElement(tag: string) {
          expect(tag).toBe('canvas');
          const c: FakeImageCanvas = {
            width: 0,
            height: 0,
            drawnArgs: [],
            pixels: new Uint8ClampedArray(0),
            getContext() {
              return {
                drawImage(...args: unknown[]) {
                  c.drawnArgs = args;
                  // Paint opaque #1e1e1e pixels (plus one transparent pixel to confirm alpha=0 is skipped).
                  c.pixels = new Uint8ClampedArray(8);
                  c.pixels.set([30, 30, 30, 255, 10, 20, 30, 0]);
                },
                getImageData() {
                  return { data: c.pixels };
                },
                putImageData(id: { data: Uint8ClampedArray }) {
                  c.pixels = id.data;
                },
              };
            },
          };
          created.push(c);
          return c;
        },
      },
    });
    return created;
  }

  test('transforms SVG pixels, upscales small SVGs to target dimensions for sharpness, and zeroes canvases on clearDarkImages', () => {
    const created = installFakeCanvasDoc();
    const svgImg = { naturalWidth: 24, naturalHeight: 24 } as unknown as HTMLImageElement;

    // Scaled up 24x24 SVG drawn at 400x400 rasterizes at crisp high resolution instead of blurry 24x24.
    const sharp = darkModeImage(svgImg, 400, 400) as unknown as FakeImageCanvas;
    expect(sharp.width).toBeGreaterThanOrEqual(400);
    expect(sharp.height).toBeGreaterThanOrEqual(400);
    expect(sharp.drawnArgs).toEqual([svgImg, 0, 0, sharp.width, sharp.height]);
    // #1e1e1e -> (211, 211, 211), transparent pixel untouched.
    expect(Array.from(sharp.pixels)).toEqual([211, 211, 211, 255, 10, 20, 30, 0]);

    // Subsequent draw at same or smaller target reuses cached canvas without re-rasterizing.
    expect(darkModeImage(svgImg, 200, 200)).toBe(sharp);
    expect(created).toHaveLength(1);

    // Zooming in past cached resolution re-rasterizes sharper and zeroes the replaced canvas.
    const zoomed = darkModeImage(svgImg, 1200, 1200) as unknown as FakeImageCanvas;
    expect(zoomed).not.toBe(sharp);
    expect(sharp.width).toBe(0);
    expect(sharp.height).toBe(0);
    expect(zoomed.width).toBeGreaterThanOrEqual(1200);
    expect(zoomed.width).toBeLessThanOrEqual(2048);

    // Unmount cleanup zeroes every dark-image offscreen canvas.
    clearDarkImages();
    expect(zoomed.width).toBe(0);
    expect(zoomed.height).toBe(0);
  });

  test('caps oversized SVGs (naturalWidth or naturalHeight > 2048) to <= 2048 px preserving aspect ratio', () => {
    installFakeCanvasDoc();

    const wide = { naturalWidth: 4096, naturalHeight: 2048 } as unknown as HTMLImageElement;
    const wideCanvas = darkModeImage(wide, 4096, 2048) as unknown as FakeImageCanvas;
    expect(wideCanvas.width).toBe(2048);
    expect(wideCanvas.height).toBe(1024);

    const tall = { naturalWidth: 1000, naturalHeight: 4000 } as unknown as HTMLImageElement;
    const tallCanvas = darkModeImage(tall, 0, 0) as unknown as FakeImageCanvas;
    expect(tallCanvas.width).toBe(512);
    expect(tallCanvas.height).toBe(2048);
  });
});
