import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { patchExcalidrawCanvasChunk, patchExcalidrawIndex } from './excalidrawCanvas';

const PROD = join(import.meta.dirname, '../node_modules/@excalidraw/excalidraw/dist/prod');

test('patches the installed Excalidraw 0.18.1 canvas chunk cleanly', () => {
  const original = readFileSync(join(PROD, 'chunk-K2UTITRG.js'), 'utf8');
  const patched = patchExcalidrawCanvasChunk(original);

  expect(patched).not.toBe(original);
  // boundTextCanvas is only allocated for arrows that actually have bound text.
  expect(patched).toContain(
    'let b=oe(e,t),E=null;if(ee(e)&&b){E=document.createElement("canvas");let g=E.getContext("2d");',
  );
  expect(patched).toContain(
    'let b=oe(i,o);if(ee(i)&&b&&e.boundTextCanvas){let E=(e.boundTextCanvas.width-e.canvas.width)/2,',
  );
  // Standard elements and freedraw render directly onto the static canvas from ShapeCache,
  // avoiding per-element offscreen <canvas> / GPU IOSurface allocations.
  expect(patched).toContain(
    'if(ee(e)&&oe(e,n)||e.id===a.croppingElementId&&Ye(e)&&e.crop!==null){let d=F1(e,n,i,a);',
  );
  expect(patched).toContain('A1(e,i,a)&&(o.filter=Ia),o.rotate(e.angle),');
  // Evicted, invalidated, and unmounted offscreen canvases have their buffers zeroed immediately.
  expect(patched).toContain(
    'P(Xe,"destroy",()=>{Xe.cache=new WeakMap,__neuronClearElementCanvases(),Jo=new WeakMap})',
  );
  expect(patched).toContain('__neuronReleaseElementCanvas(Jo.get(t)),Jo.delete(t);');
  expect(patched).toContain(
    'return __neuronReleaseElementCanvas(i),U?(__neuronTrackElementCanvas(U),Jo.set(e,U),U):(Jo.delete(e),null)',
  );
});

test('patches the installed Excalidraw 0.18.1 index unmount cleanly', () => {
  const original = readFileSync(join(PROD, 'index.js'), 'utf8');
  const patched = patchExcalidrawIndex(original);

  expect(patched).not.toBe(original);
  expect(patched).toContain(
    'this.canvas&&(this.canvas.width=0,this.canvas.height=0),this.interactiveCanvas&&(this.interactiveCanvas.width=0,this.interactiveCanvas.height=0)',
  );
});

test('fails loudly if an Excalidraw upgrade changes the canvas chunk or unmount shape', () => {
  expect(() => patchExcalidrawCanvasChunk('export const nope = 1;')).toThrow(
    /@excalidraw\/excalidraw/,
  );
  expect(() => patchExcalidrawIndex('export const nope = 1;')).toThrow(/@excalidraw\/excalidraw/);
});

test('patched renderElement draws regular elements directly with zero offscreen canvases, keeps boundTextCanvas for arrows with bound text, and releases canvases on zoom change and unmount', () => {
  // Minimal faithful slice of chunk-K2UTITRG.js matching all patched sites.
  const fixture = [
    'var P=(o,k,v)=>{o[k]=v},Xe={cache:new WeakMap,get:t=>Xe.cache.get(t)};',
    'P(Xe,"destroy",()=>{Xe.cache=new WeakMap}),P(Xe,"generateElementShape",(t,n)=>{let r=n?.isExporting?void 0:Xe.get(t);if(r!==void 0)return r;Jo.delete(t);return Xe.cache.set(t,{}),{}});',
    'var he=Xe,Ia="invert(100%)";',
    'var K1=(e,t,n,r,o)=>{let i=document.createElement("canvas"),a=i.getContext("2d"),s=1,{width:d,height:c,scale:l}={width:40,height:20,scale:1};if(!d||!c)return null;i.width=d,i.height=c;let b=oe(e,t),E=document.createElement("canvas"),g=E.getContext("2d");if(ee(e)&&b){E.width=50;E.height=50;g.clearRect(0,0,10,10)}return{element:e,canvas:i,theme:o.theme,scale:l,zoomValue:n.value,boundTextElementVersion:b?.version||null,containingFrameOpacity:100,boundTextCanvas:E,angle:e.angle,imageCrop:null}};',
    'var Jo=new WeakMap,F1=(e,t,n,r)=>{let o=r.zoom,i=Jo.get(e),a=i&&i.zoomValue!==o.value;if(!i||a){let U=K1(e,t,o,n,r);return U?(Jo.set(e,U),U):null}return i};',
    'var ya=(e,t,n,r,o)=>{let i=e.element;let b=oe(i,o);if(ee(i)&&b){let E=(e.boundTextCanvas.width-e.canvas.width)/2,g=0;t.drawImage(e.boundTextCanvas,E,g)}else{t.drawImage(e.canvas,0)}};',
    'var Fn=(e,t,n,r,o,i,a)=>{switch(e.type){case"freedraw":{if(he.generateElementShape(e,null),i.isExporting){let[d,c,l,U]=C(e,t),p=(d+l)/2+a.scrollX,m=(c+U)/2+a.scrollY,b=(l-d)/2-(e.x-d),E=(U-c)/2-(e.y-c);o.save(),o.translate(p,m),o.rotate(e.angle),o.translate(-b,-E),ni(e,r,o,i,a),o.restore()}else{let d=F1(e,n,i,a);if(!d)return;ya(d,o,i,a,n)}break}case"rectangle":case"arrow":case"image":case"text":{if(he.generateElementShape(e,i),i.isExporting){ni(e,r,o,i,a)}else{let d=F1(e,n,i,a);if(!d)return;let c=o.imageSmoothingEnabled;if(!a?.shouldCacheIgnoreZoom&&(!e.angle||od(e.angle))&&(o.imageSmoothingEnabled=!1),e.id===a.croppingElementId&&Ye(d.element)&&d.element.crop!==null){o.save(),o.globalAlpha=.1;let l=K1(N1(d.element,t),n,a.zoom,i,a);l&&ya(l,o,i,a,n),o.restore()}ya(d,o,i,a,n),o.imageSmoothingEnabled=c}break}}};',
    'return { Xe, F1, Fn };',
  ].join('\n');

  const patched = patchExcalidrawCanvasChunk(fixture);

  type FakeCanvas = {
    width: number;
    height: number;
    getContext: () => { clearRect: () => void };
  };
  const created: FakeCanvas[] = [];
  const document = {
    createElement(tag: string) {
      expect(tag).toBe('canvas');
      const canvas: FakeCanvas = {
        width: 300,
        height: 150,
        getContext: () => ({ clearRect() {} }),
      };
      created.push(canvas);
      return canvas;
    },
  };

  type El = {
    id: string;
    type: string;
    x: number;
    y: number;
    width: number;
    height: number;
    angle: number;
    crop?: unknown;
    scale?: [number, number];
    boundText?: { version: number };
  };
  const drawnDirect: Array<{ id: string; filter: string }> = [];
  const drawnCanvas: FakeCanvas[] = [];
  const makeCtx = () => {
    const stack: string[] = [];
    const ctx = {
      filter: 'none',
      globalAlpha: 1,
      imageSmoothingEnabled: true,
      save() {
        stack.push(ctx.filter);
      },
      restore() {
        ctx.filter = stack.pop() ?? 'none';
      },
      translate() {},
      rotate() {},
      scale() {},
      drawImage(c: FakeCanvas) {
        drawnCanvas.push(c);
      },
    };
    return ctx;
  };

  const deps = {
    document,
    ee: (e: El | null) => e?.type === 'arrow',
    oe: (e: El) => e.boundText ?? null,
    Ye: (e: El) => e.type === 'image',
    k: (e: El) => e.type === 'text',
    qe: () => null,
    O1: () => false,
    od: () => false,
    N1: (e: El) => e,
    z: { getBoundTextElementPosition: () => ({ x: 0, y: 0 }) },
    A1: (e: El, _i: unknown, a: { theme: string }) => e.type === 'image' && a.theme === 'dark',
    C: (e: El) => [e.x, e.y, e.x + e.width, e.y + e.height],
    ni: (e: El, _r: unknown, ctx: { filter: string }) =>
      drawnDirect.push({ id: e.id, filter: ctx.filter }),
  };

  const run = new Function(...Object.keys(deps), patched) as (...args: unknown[]) => {
    Xe: { destroy: () => void };
    F1: (
      e: El,
      t: null,
      n: null,
      r: { zoom: { value: number }; theme: string },
    ) => { element: El; canvas: FakeCanvas; boundTextCanvas: FakeCanvas | null };
    Fn: (
      e: El,
      t: null,
      n: null,
      r: null,
      o: ReturnType<typeof makeCtx>,
      i: { isExporting: boolean },
      a: {
        scrollX: number;
        scrollY: number;
        zoom: { value: number };
        theme: string;
        croppingElementId: string | null;
      },
    ) => void;
  };
  const { Xe, Fn } = run(...Object.values(deps));

  const ctx = makeCtx();
  const appState = {
    scrollX: 0,
    scrollY: 0,
    zoom: { value: 1 },
    theme: 'dark',
    croppingElementId: null,
  };

  // 1. Rectangle, freedraw, text, and dark-mode image all draw directly with ZERO offscreen canvases.
  Fn(
    { id: 'r1', type: 'rectangle', x: 0, y: 0, width: 40, height: 20, angle: 0 },
    null,
    null,
    null,
    ctx,
    { isExporting: false },
    appState,
  );
  Fn(
    { id: 'f1', type: 'freedraw', x: 0, y: 0, width: 40, height: 20, angle: 0 },
    null,
    null,
    null,
    ctx,
    { isExporting: false },
    appState,
  );
  Fn(
    { id: 'img1', type: 'image', x: 0, y: 0, width: 40, height: 20, angle: 0, scale: [1, 1] },
    null,
    null,
    null,
    ctx,
    { isExporting: false },
    appState,
  );
  expect(created).toHaveLength(0);
  expect(drawnDirect).toEqual([
    { id: 'r1', filter: 'none' },
    { id: 'f1', filter: 'none' },
    { id: 'img1', filter: 'invert(100%)' },
  ]);
  expect(ctx.filter).toBe('none');

  // 2. Arrow WITH bound text uses offscreen canvas + boundTextCanvas so the clearRect hole stays intact.
  const arrowWithText: El = {
    id: 'a1',
    type: 'arrow',
    x: 0,
    y: 0,
    width: 40,
    height: 20,
    angle: 0,
    boundText: { version: 1 },
  };
  Fn(arrowWithText, null, null, null, ctx, { isExporting: false }, appState);
  expect(created).toHaveLength(2);
  expect(drawnCanvas).toEqual([created[1]]);

  // 3. Re-rendering the arrow at a new zoom zeroes the replaced canvases immediately.
  Fn(
    arrowWithText,
    null,
    null,
    null,
    ctx,
    { isExporting: false },
    { ...appState, zoom: { value: 0.5 } },
  );
  expect(created[0]!.width).toBe(0);
  expect(created[1]!.width).toBe(0);
  expect(created[2]!.width).toBe(40);
  expect(created[3]!.width).toBe(50);

  // 4. Unmount (Xe.destroy) zeroes remaining cached canvases.
  Xe.destroy();
  expect(created[2]!.width).toBe(0);
  expect(created[3]!.width).toBe(0);
});
