import { describe, expect, test } from 'vitest';
import { hasXiaolaiChars, needsInteractiveCanvas, textNeedsXiaolai } from './excalidrawHelpers';

const idleAppState = () => ({
  editingLinearElement: null as unknown,
  selectionElement: null as unknown,
  isCropping: false,
  editingTextElement: null as unknown,
  isBindingEnabled: true,
  suggestedBindings: [] as unknown[],
  frameToHighlight: null as unknown,
  elementsToHighlight: null as unknown[] | null,
  selectedLinearElement: null as unknown,
  editingGroupId: null as string | null,
  selectedGroupIds: {} as Record<string, boolean>,
  croppingElementId: null as string | null,
  searchMatches: [] as unknown[],
  snapLines: [] as unknown[],
});

const idleRenderConfig = () => ({
  remoteSelectedElementIds: new Map<string, string[]>(),
  remotePointerViewportCoords: new Map<string, { x: number; y: number }>(),
  renderScrollbars: false,
});

describe('needsInteractiveCanvas', () => {
  test('returns false when completely idle', () => {
    expect(needsInteractiveCanvas([], idleAppState(), idleRenderConfig())).toBe(false);
    // Null suggested bindings, empty highlight arrays, and falsy selectedGroupIds are also idle.
    expect(
      needsInteractiveCanvas(
        [],
        {
          ...idleAppState(),
          suggestedBindings: [null, undefined],
          elementsToHighlight: [],
          selectedGroupIds: { g1: false },
        },
        idleRenderConfig(),
      ),
    ).toBe(false);
    // Suggested bindings when binding is disabled are idle.
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), isBindingEnabled: false, suggestedBindings: [{ id: 'a' }] },
        idleRenderConfig(),
      ),
    ).toBe(false);
    // selectionElement while cropping is skipped by Excalidraw.
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), selectionElement: { id: 's' }, isCropping: true },
        idleRenderConfig(),
      ),
    ).toBe(false);
  });

  test('returns true for every active interactive overlay condition', () => {
    expect(needsInteractiveCanvas([{ id: 'e1' }], idleAppState(), idleRenderConfig())).toBe(true);
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), selectionElement: { id: 'sel' } },
        idleRenderConfig(),
      ),
    ).toBe(true);
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), editingLinearElement: { elementId: 'l1' } },
        idleRenderConfig(),
      ),
    ).toBe(true);
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), selectedLinearElement: { elementId: 'l1' } },
        idleRenderConfig(),
      ),
    ).toBe(true);
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), editingTextElement: { id: 't1' } },
        idleRenderConfig(),
      ),
    ).toBe(true);
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), suggestedBindings: [{ id: 'b1' }] },
        idleRenderConfig(),
      ),
    ).toBe(true);
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), frameToHighlight: { id: 'f1' } },
        idleRenderConfig(),
      ),
    ).toBe(true);
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), elementsToHighlight: [{ id: 'h1' }] },
        idleRenderConfig(),
      ),
    ).toBe(true);
    expect(
      needsInteractiveCanvas([], { ...idleAppState(), editingGroupId: 'g1' }, idleRenderConfig()),
    ).toBe(true);
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), selectedGroupIds: { g1: true } },
        idleRenderConfig(),
      ),
    ).toBe(true);
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), croppingElementId: 'img1' },
        idleRenderConfig(),
      ),
    ).toBe(true);
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), searchMatches: [{ id: 't1' }] },
        idleRenderConfig(),
      ),
    ).toBe(true);
    expect(
      needsInteractiveCanvas(
        [],
        { ...idleAppState(), snapLines: [{ type: 'points' }] },
        idleRenderConfig(),
      ),
    ).toBe(true);
    expect(
      needsInteractiveCanvas([], idleAppState(), {
        ...idleRenderConfig(),
        remoteSelectedElementIds: new Map([['e1', ['u1']]]),
      }),
    ).toBe(true);
    expect(
      needsInteractiveCanvas([], idleAppState(), {
        ...idleRenderConfig(),
        remotePointerViewportCoords: new Map([['u1', { x: 10, y: 20 }]]),
      }),
    ).toBe(true);
    expect(
      needsInteractiveCanvas([], idleAppState(), {
        ...idleRenderConfig(),
        renderScrollbars: true,
      }),
    ).toBe(true);
  });
});

describe('Xiaolai CJK font deferral detection', () => {
  test('skips Xiaolai for ASCII, extended Latin, European currencies, and English typography punctuation', () => {
    expect(textNeedsXiaolai('')).toBe(false);
    expect(textNeedsXiaolai('Label 123 — café naïve Łódź “quotes” ’s … → ©')).toBe(false);
    expect(textNeedsXiaolai('Price: €42 or ₹999')).toBe(false);
    expect(hasXiaolaiChars({ 5: new Set('Hello world — test’s 123 €') })).toBe(false);
  });

  test('triggers Xiaolai for Han, Hiragana, Katakana, Hangul, CJK punctuation, and supplementary ideographs', () => {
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
});
