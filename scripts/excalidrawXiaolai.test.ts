import { describe, expect, test } from 'vitest';
import { XIAOLAI_FONT_RUNTIME } from './excalidrawXiaolai';

function buildXiaolaiHarness() {
  const registered = new Map<number, unknown>();
  const loadCalls: Array<{ families: number[]; chars: Record<number, string[]> }> = [];
  const onLoadedCalls: unknown[][] = [];
  const Mn = 'Xiaolai' as const;
  const Ie = { Virgil: 1, Helvetica: 2, Cascadia: 3, Excalifont: 5, Nunito: 6 };
  const Un = { [Mn]: 100 };
  const Fr = { 5: { metrics: {} }, 100: { metrics: {} } };
  const b1 = [{ uri: 'x1.woff2' }];
  const ne = {
    registered,
    register(name: string, _meta: unknown, ...faces: unknown[]) {
      const id = Un[name as keyof typeof Un] ?? 0;
      registered.set(id, faces);
    },
    async loadFontFaces(families: number[], chars: Record<number, Set<string>>) {
      loadCalls.push({
        families,
        chars: Object.fromEntries(Object.entries(chars).map(([k, v]) => [k, [...v]])),
      });
      return [{ family: Mn }];
    },
  };
  const deps = {
    ne,
    Nn: ne,
    Mn,
    Ie,
    Un,
    Fr,
    b1,
    Ee: ({ fontFamily, fontSize }: { fontFamily: number; fontSize: number }) =>
      `${fontSize}px Family${fontFamily}`,
    window: { document: { fonts: { check: () => false } } },
  };
  const runtime = new Function(
    ...Object.keys(deps),
    `${XIAOLAI_FONT_RUNTIME}
return {
  textNeedsXiaolai: __neuronTextNeedsXiaolai,
  hasXiaolaiChars: __neuronHasXiaolaiChars,
  trackFonts: __neuronTrackFonts,
  maybeLoadXiaolai: __neuronMaybeLoadXiaolai,
};`,
  )(...Object.values(deps)) as {
    textNeedsXiaolai: (text: string) => boolean;
    hasXiaolaiChars: (charsPerFamily: Record<number, Iterable<string>>) => boolean;
    trackFonts: (inst: { onLoaded: (f: unknown[]) => void }) => void;
    maybeLoadXiaolai: (e: { text: string; fontFamily: number | string }) => void;
  };
  runtime.trackFonts({ onLoaded: (f) => onLoadedCalls.push(f) });
  return { ...runtime, registered, loadCalls, onLoadedCalls, Ie, Un, Mn };
}

describe('Xiaolai CJK font deferral detection', () => {
  test('skips Xiaolai for ASCII, extended Latin, European currencies, and English typography punctuation', () => {
    const { textNeedsXiaolai, hasXiaolaiChars } = buildXiaolaiHarness();
    expect(textNeedsXiaolai('')).toBe(false);
    expect(textNeedsXiaolai('Label 123 — café naïve Łódź “quotes” ’s … → ©')).toBe(false);
    expect(textNeedsXiaolai('Price: €42 or ₹999')).toBe(false);
    expect(hasXiaolaiChars({ 5: new Set('Hello world — test’s 123 €') })).toBe(false);
  });

  test('triggers Xiaolai for Han, Hiragana, Katakana, Hangul, CJK punctuation, and supplementary ideographs', () => {
    const { textNeedsXiaolai, hasXiaolaiChars } = buildXiaolaiHarness();
    expect(textNeedsXiaolai('你好')).toBe(true);
    expect(textNeedsXiaolai('Hello 世界')).toBe(true);
    expect(textNeedsXiaolai('ひらがな')).toBe(true);
    expect(textNeedsXiaolai('カタカナ')).toBe(true);
    expect(textNeedsXiaolai('한국어')).toBe(true);
    expect(textNeedsXiaolai('「引用」')).toBe(true);
    expect(textNeedsXiaolai('‥')).toBe(true);
    expect(textNeedsXiaolai('￥100')).toBe(true);
    expect(textNeedsXiaolai('𠀀')).toBe(true);
    expect(hasXiaolaiChars({ 5: new Set(['A', 'B', '漢']) })).toBe(true);
  });

  test('only triggers Xiaolai registration/loading for Excalifont or Xiaolai, never Helvetica or other families', async () => {
    const h = buildXiaolaiHarness();

    // Non-Excalifont families (Helvetica, Cascadia, Virgil, Nunito) do not fall back to Xiaolai in Excalidraw's bo(e).
    h.maybeLoadXiaolai({ text: '你好世界', fontFamily: h.Ie.Helvetica });
    h.maybeLoadXiaolai({ text: '你好世界', fontFamily: h.Ie.Cascadia });
    h.maybeLoadXiaolai({ text: '你好世界', fontFamily: h.Ie.Virgil });
    h.maybeLoadXiaolai({ text: '你好世界', fontFamily: h.Ie.Nunito });
    await Promise.resolve();
    expect(h.registered.has(h.Un[h.Mn])).toBe(false);
    expect(h.loadCalls).toHaveLength(0);

    // Excalifont falls back to Xiaolai: registers and loads CJK subset, then notifies Fonts instances.
    h.maybeLoadXiaolai({ text: '你好', fontFamily: h.Ie.Excalifont });
    await Promise.resolve();
    await Promise.resolve();
    expect(h.registered.has(h.Un[h.Mn])).toBe(true);
    expect(h.loadCalls).toHaveLength(1);
    expect(h.onLoadedCalls).toHaveLength(1);

    // Direct Xiaolai fontFamily (numeric Un[Mn] or string Mn) also triggers loading for unseen CJK chars.
    h.maybeLoadXiaolai({ text: '世界', fontFamily: h.Un[h.Mn] });
    await Promise.resolve();
    await Promise.resolve();
    expect(h.loadCalls).toHaveLength(2);
    expect(h.onLoadedCalls).toHaveLength(2);
  });
});
