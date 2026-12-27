import { describe, expect, test } from 'vitest';
import { darkModeColor, darkModeRgb, setDarkCanvas } from './excalidrawDarkColor';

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

  test('transforms hsl/hsla colours used by Excalidraw collaborators', () => {
    expect(darkModeColor('hsl(0, 100%, 50%)')).toBe('rgb(255, 144, 144)');
    expect(darkModeColor('hsla(120, 100%, 50%, 0.5)')).toBe('rgba(0, 143, 0, 0.5)');
    expect(darkModeColor('hsl(240 100% 50% / 25%)')).toBe('rgba(206, 206, 255, 0.25)');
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
  test('transforms fillStyle and strokeStyle in dark mode, passes through in light mode and for non-strings', () => {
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

    // Switching back to light mode disables transformation without reinstalling descriptors.
    setDarkCanvas(ctx as unknown as CanvasRenderingContext2D, false);
    ctx.fillStyle = '#1e1e1e';
    ctx.strokeStyle = '#ff0000';
    expect(ctx.fillStyle).toBe('#1e1e1e');
    expect(ctx.strokeStyle).toBe('#ff0000');

    // Transparent stays transparent in dark mode (preserves Neuron Theme canvas background).
    setDarkCanvas(ctx as unknown as CanvasRenderingContext2D, true);
    ctx.fillStyle = 'transparent';
    expect(ctx.fillStyle).toBe('transparent');
  });
});
