import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { NEURON_RESTORED, NEURON_RESTORED_KEY } from '../src/renderer/drawingLoader';
import {
  excalidrawCanvasPlugin,
  patchExcalidrawCanvasChunk,
  patchExcalidrawIndex,
} from './excalidrawCanvas';

const PROD = join(import.meta.dirname, '../node_modules/@excalidraw/excalidraw/dist/prod');

const findCanvasChunk = () =>
  readdirSync(PROD).find(
    (name) =>
      name.endsWith('.js') && readFileSync(join(PROD, name), 'utf8').includes('boundTextCanvas'),
  );

test('patches the installed Excalidraw 0.18.1 canvas chunk cleanly', () => {
  const chunkFile = findCanvasChunk();
  expect(chunkFile).toBeDefined();
  const original = readFileSync(join(PROD, chunkFile!), 'utf8');
  const patched = patchExcalidrawCanvasChunk(original);

  expect(patched).not.toBe(original);
  // 1. Offscreen element canvas elimination & immediate buffer zeroing.
  expect(patched).toContain(
    'let b=oe(e,t),E=null;if(ee(e)&&b){E=document.createElement("canvas");let g=E.getContext("2d");',
  );
  expect(patched).toContain(
    'let b=oe(i,o);if(ee(i)&&b&&e.boundTextCanvas){let E=(e.boundTextCanvas.width-e.canvas.width)/2,',
  );
  expect(patched).toContain(
    'if(ee(e)&&oe(e,n)||e.id===a.croppingElementId&&Ye(e)&&e.crop!==null){let d=F1(e,n,i,a);',
  );
  expect(patched).toContain(
    'P(Xe,"destroy",()=>{Xe.cache=new WeakMap,__neuronClearElementCanvases(),Jo=new WeakMap})',
  );
  expect(patched).toContain('__neuronReleaseElementCanvas(Jo.get(t)),Jo.delete(t);');
  expect(patched).toContain(
    'return __neuronReleaseElementCanvas(i),U?(__neuronTrackElementCanvas(U),Jo.set(e,U),U):(Jo.delete(e),null)',
  );

  // 2. Pure-JS dark-canvas colour transform with ZERO ctx.filter calls (avoids Skia Graphite crash).
  expect(patched).toContain('__neuronSetDarkCanvas(s,o===ke.DARK)');
  expect(patched).toContain('__neuronSetDarkCanvas(a,o.theme===ke.DARK)');
  expect(patched).not.toContain('s.filter=Io');
  expect(patched).not.toContain('a.filter=Ia');
  expect(patched).not.toContain('o.filter=Ia');

  // 3. Dark-canvas link badges, dir-attribute dedup, and deferred Xiaolai CJK font loading.
  expect(patched).toContain('n.theme===ke.DARK?__neuronDarkImage(__ic,E.width,E.height):__ic');
  expect(patched).toContain('n.canvas.getAttribute("dir")!==(i?"rtl":"ltr")');
  expect(patched).not.toContain('n("Virgil",...yc),n(Mn,...b1),n(Tn,...jd)');
  expect(patched).toContain('n("Virgil",...yc),n(Tn,...jd)');
  expect(patched).toContain('__neuronHasXiaolaiChars(n)&&__neuronEnsureXiaolai()');
  expect(patched).toContain('if(Sd(d)){__neuronEnsureXiaolai();let c=Un[Mn]');
  expect(patched).toContain('__neuronMaybeLoadXiaolai(e)');
  expect(patched).toContain('__neuronTrackFonts(this)');

  // 4. Omit remote https://esm.sh/... fallback font URL when EXCALIDRAW_ASSET_PATH provides local URLs.
  expect(patched).toContain(
    'return !r.length&&r.push(new URL(n,jn.ASSETS_FALLBACK_URL)),r}static getFormat(t){',
  );
  expect(patched).not.toContain(
    'return r.push(new URL(n,jn.ASSETS_FALLBACK_URL)),r}static getFormat(t){',
  );
});

test('patched installed chunk omits remote esm.sh font fallback when EXCALIDRAW_ASSET_PATH is set', () => {
  const chunkFile = findCanvasChunk()!;
  const original = readFileSync(join(PROD, chunkFile), 'utf8');
  const patched = patchExcalidrawCanvasChunk(original);

  const start = patched.indexOf('var jn=class jn{');
  const end = patched.indexOf(';var Xo=jn;', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);

  const classSrc = `${patched.slice(start, end)};return jn;`;
  const fakeWindow: { EXCALIDRAW_ASSET_PATH?: string | string[]; location: { origin: string } } = {
    location: { origin: 'http://localhost' },
  };
  const P = (o: Record<string, unknown>, k: string, v: unknown) => {
    o[k] = v;
  };
  const jn = new Function('window', 'P', 'M', 'Wn', classSrc)(fakeWindow, P, {}, 'local:') as {
    createUrls: (uri: string) => URL[];
  };

  // String EXCALIDRAW_ASSET_PATH (Neuron's packaged file:// URL): local URL only, never esm.sh.
  fakeWindow.EXCALIDRAW_ASSET_PATH =
    'file:///Applications/Neuron.app/Contents/Resources/app/.vite/renderer/main_window/';
  const localUrls = jn.createUrls('./fonts/Excalifont/Excalifont-Regular.woff2');
  expect(localUrls.map(String)).toEqual([
    'file:///Applications/Neuron.app/Contents/Resources/app/.vite/renderer/main_window/fonts/Excalifont/Excalifont-Regular.woff2',
  ]);
  expect(localUrls.some((u) => String(u).includes('esm.sh'))).toBe(false);

  // Array EXCALIDRAW_ASSET_PATH: local URLs only, never esm.sh.
  fakeWindow.EXCALIDRAW_ASSET_PATH = ['https://local.test/assets/'];
  const arrayUrls = jn.createUrls('./fonts/Excalifont/Excalifont-Regular.woff2');
  expect(arrayUrls.map(String)).toEqual([
    'https://local.test/assets/fonts/Excalifont/Excalifont-Regular.woff2',
  ]);
  expect(arrayUrls.some((u) => String(u).includes('esm.sh'))).toBe(false);

  // Unset EXCALIDRAW_ASSET_PATH: retains remote esm.sh fallback.
  fakeWindow.EXCALIDRAW_ASSET_PATH = undefined;
  const fallbackUrls = jn.createUrls('./fonts/Excalifont/Excalifont-Regular.woff2');
  expect(fallbackUrls.map(String)).toEqual([
    'https://esm.sh/@excalidraw/excalidraw/dist/prod/fonts/Excalifont/Excalifont-Regular.woff2',
  ]);
});

test('patches the installed Excalidraw 0.18.1 index cleanly', () => {
  const original = readFileSync(join(PROD, 'index.js'), 'utf8');
  const patched = patchExcalidrawIndex(original);

  expect(patched).not.toBe(original);
  // 1. Unmount zeroes display canvases.
  expect(patched).toContain(
    'this.canvas&&(this.canvas.width=0,this.canvas.height=0),this.interactiveCanvas&&(this.interactiveCanvas.width=0,this.interactiveCanvas.height=0)',
  );
  // 2. Lazy-sized interactive canvas (0×0 when idle, resized on demand when active, dark theme passed).
  expect(patched).toContain('if(!__neuronNeedsInteractive(r,a,l))');
  expect(patched).toContain(
    'Is({canvas:e,scale:i,normalizedWidth:c,normalizedHeight:m,theme:a.theme})',
  );
  expect(patched).toContain(
    'Is({canvas:e,scale:i,normalizedWidth:s,normalizedHeight:c,theme:a.theme})',
  );
  expect(patched).toContain(
    'className:"excalidraw__canvas interactive",style:{width:e.appState.width,height:e.appState.height,cursor:e.appState.viewModeEnabled?we.GRAB:we.AUTO},width:0,height:0,',
  );
  // 3. Initial viewport sizing, skip static draw while isLoading, and skip redundant double restore().
  expect(patched).toContain(
    'width:t.initialData?.appState?.width||window.innerWidth,height:t.initialData?.appState?.height||window.innerHeight',
  );
  expect(patched).toContain('if(e.appState.isLoading)return;');
  expect(patched).toContain('isLoading:e.isLoading,');
  expect(patched).toContain(`t?.[Symbol.for(${JSON.stringify(NEURON_RESTORED_KEY)})]?`);
});

test('fails loudly if an Excalidraw upgrade changes the canvas chunk or index shape', () => {
  expect(() => patchExcalidrawCanvasChunk('export const nope = 1;')).toThrow(
    /@excalidraw\/excalidraw/,
  );
  expect(() => patchExcalidrawIndex('export const nope = 1;')).toThrow(/@excalidraw\/excalidraw/);
});

test('excalidrawCanvasPlugin transforms prod files and enforces both patches on build', () => {
  const chunkFile = findCanvasChunk()!;
  const chunkCode = readFileSync(join(PROD, chunkFile), 'utf8');
  const indexCode = readFileSync(join(PROD, 'index.js'), 'utf8');

  const plugin = excalidrawCanvasPlugin();
  const configResolved = plugin.configResolved as (config: { command: string }) => void;
  const buildStart = plugin.buildStart as () => void;
  const transform = plugin.transform as (
    code: string,
    id: string,
  ) => { code: string; map: null } | null;
  const buildEnd = plugin.buildEnd as (error?: Error) => void;

  // Unrelated files and dev-mode buildEnd are left untouched.
  configResolved({ command: 'serve' });
  buildStart();
  expect(transform('const x = 1;', '/app/src/foo.ts')).toBeNull();
  expect(
    transform('const x = 1;', '/node_modules/@excalidraw/excalidraw/dist/prod/other.js'),
  ).toBeNull();
  expect(() => buildEnd()).not.toThrow();

  // Production build fails loudly if patches did not match.
  configResolved({ command: 'build' });
  buildStart();
  expect(() => buildEnd()).toThrow(/did not match during build/);
  // Build errors skip our post-check so the original error surfaces.
  expect(() => buildEnd(new Error('earlier error'))).not.toThrow();

  // Transforming both prod files satisfies buildEnd (including Windows separators & query strings).
  buildStart();
  const tChunk = transform(
    chunkCode,
    `C:\\repo\\node_modules\\@excalidraw\\excalidraw\\dist\\prod\\${chunkFile}`,
  );
  const tIndex = transform(
    indexCode,
    '/repo/node_modules/@excalidraw/excalidraw/dist/prod/index.js?v=1',
  );
  expect(tChunk?.code).toContain('__neuronSetDarkCanvas');
  expect(tIndex?.code).toContain('__neuronNeedsInteractive');
  expect(() => buildEnd()).not.toThrow();
});

test('patched chunk handles dark colours, SVG upscaling, link badges, dir dedup, and interactive multi-subset CJK loading', async () => {
  // Minimal faithful slice of the canvas chunk matching all patched sites.
  const fixture = [
    'var P=(o,k,v)=>{o[k]=v},Xe={cache:new WeakMap,get:t=>Xe.cache.get(t)},ke={LIGHT:"light",DARK:"dark"},H={svg:"image/svg+xml",png:"image/png"},Io="invert(93%) hue-rotate(180deg)",Ia="invert(100%)",Mn="Xiaolai",Tn="Segoe UI Emoji",Ie={Virgil:1,Excalifont:5},Un={[Mn]:100,[Tn]:1e3},Fr={1:{metrics:{}},5:{metrics:{}},100:{metrics:{}},1000:{metrics:{}}},Gd=[],Qd=[],sc=[],dc=[],lc=[],pc=[],xc=[],yc=[{uri:"v.woff2"}],b1=[{uri:"x1.woff2"},{uri:"x2.woff2"}],jd=[];',
    'var Ee=({fontFamily:t,fontSize:e})=>`${e}px Family${t}`;',
    'P(Xe,"destroy",()=>{Xe.cache=new WeakMap}),P(Xe,"generateElementShape",(t,n)=>{let r=n?.isExporting?void 0:Xe.get(t);if(r!==void 0)return r;Jo.delete(t);return Xe.cache.set(t,{}),{}});',
    'var he=Xe;',
    'var jn=class jn{static createUrls(t){let n=t.replace(/^\\/+/, ""),r=[];if(typeof window.EXCALIDRAW_ASSET_PATH=="string")r.push(new URL(n,window.EXCALIDRAW_ASSET_PATH));return r.push(new URL(n,jn.ASSETS_FALLBACK_URL)),r}static getFormat(t){return""}};P(jn,"ASSETS_FALLBACK_URL","https://esm.sh/@excalidraw/excalidraw/dist/prod/");',
    'class Xo{constructor(t,n,r){this.family=t;this.fontFace={family:t,uri:n,descriptors:r}}}',
    'var ne=class ne{constructor(t){P(this,"scene");P(this,"onLoaded",f=>{onLoadedCalls.push(f);this.scene.triggerUpdate()});P(this,"loadSceneFonts",async()=>{let t=[],n={};return ne.loadFontFaces(t,n)});this.scene=t}static get registered(){return ne._registered?ne._initialized||(ne._registered=new Map([...ne.init().entries(),...ne._registered.entries()])):ne._registered=ne.init(),ne._registered}static async generateFontFaceDeclarations(t){let n=[5],r={5:new Set(t)},o=5;if(o){let d=Array.from(r[o]).join("");if(Sd(d)){let c=Un[Mn];r[c]=new Set(d),n.unshift(Un[Mn])}}return n}static async loadFontFaces(t,n){for(let{fontFaces:a,metadata:s}of ne.registered.values())if(!s?.local)for(let{fontFace:d}of a)window.document.fonts.has(d)||window.document.fonts.add(d);loadFontCalls.push({families:t,chars:Object.fromEntries(Object.entries(n).map(([k,v])=>[k,[...v].join("")]))});return Array.from(window.document.fonts)}static register(t,n,...r){let o=Ie[t]??Un[t];return this.registered.get(o)||this.registered.set(o,{metadata:n,fontFaces:r.map(({uri:a,descriptors:s})=>new Xo(t,a,s))}),this.registered}static init(){let t={registered:new Map},n=(r,...o)=>{let i=Ie[r]??Un[r],a=Fr[i]??Fr[Ie.Excalifont];ne.register.call(t,r,a,...o)};return n("Cascadia",...Gd),n("Comic Shanns",...Qd),n("Excalifont",...sc),n("Helvetica",...dc),n("Liberation Sans",...lc),n("Lilita One",...pc),n("Nunito",...xc),n("Virgil",...yc),n(Mn,...b1),n(Tn,...jd),ne._initialized=!0,t.registered}};',
    'var Nn=ne;',
    'var rp=({canvas:e,scale:t,normalizedWidth:n,normalizedHeight:r,theme:o,isExporting:i,viewBackgroundColor:a})=>{let s=e.getContext("2d");return s.setTransform(1,0,0,1,0,0),s.scale(t,t),i&&o===ke.DARK&&(s.filter=Io),typeof a=="string"?((a==="transparent"||a.length===5||a.length===9||/(hsla|rgba)\\(/.test(a))&&s.clearRect(0,0,n,r),s.save(),s.fillStyle=a,s.fillRect(0,0,n,r),s.restore()):s.clearRect(0,0,n,r),s};',
    'var ni=(e,t,n,r,o)=>{switch(e.type){case"rectangle":{n.fillStyle=e.backgroundColor;n.strokeStyle=e.strokeColor;drawnDirect.push({id:e.id,fill:n.fillStyle,stroke:n.strokeStyle,filter:n.filter});break}case"arrow":{n.strokeStyle=e.strokeColor;drawnDirect.push({id:e.id,stroke:n.strokeStyle,filter:n.filter});break}case"freedraw":{n.fillStyle=e.strokeColor;drawnDirect.push({id:e.id,fill:n.fillStyle,filter:n.filter});break}case"image":{let i=At(e)?r.imageCache.get(e.fileId)?.image:void 0;if(i!=null&&!(i instanceof Promise)){e.roundness&&n.roundRect&&(n.beginPath(),n.roundRect(0,0,e.width,e.height,it(Math.min(e.width,e.height),e)),n.clip());let{x:a,y:s,width:d,height:c}=e.crop?e.crop:{x:0,y:0,width:i.naturalWidth,height:i.naturalHeight};n.drawImage(i,a,s,d,c,0,0,e.width,e.height)}else Fm(e,n);break}default:if(k(e)){let i=Po(e.text),a=i&&!n.canvas.isConnected;a&&document.body.appendChild(n.canvas),n.canvas.setAttribute("dir",i?"rtl":"ltr"),n.save(),n.fillStyle=e.strokeColor,drawnDirect.push({id:e.id,fill:n.fillStyle,filter:n.filter}),n.restore()}}};',
    'var K1=(e,t,n,r,o)=>{let i=document.createElement("canvas"),a=i.getContext("2d"),s=1,{width:d,height:c,scale:l}={width:40,height:20,scale:1};if(!d||!c)return null;i.width=d,i.height=c;a.save();let m=_1.canvas(i);A1(e,r,o)&&(a.filter=Ia),ni(e,m,a,r,o),a.restore();let b=oe(e,t),E=document.createElement("canvas"),g=E.getContext("2d");if(ee(e)&&b){E.width=50;E.height=50;g.clearRect(0,0,10,10)}return{element:e,canvas:i,theme:o.theme,scale:l,zoomValue:n.value,boundTextElementVersion:b?.version||null,containingFrameOpacity:100,boundTextCanvas:E,angle:e.angle,imageCrop:null}};',
    'var Jo=new WeakMap,F1=(e,t,n,r)=>{let o=r.zoom,i=Jo.get(e),a=i&&i.zoomValue!==o.value;if(!i||a){let U=K1(e,t,o,n,r);return U?(Jo.set(e,U),U):null}return i};',
    'var ya=(e,t,n,r,o)=>{let i=e.element;let b=oe(i,o);if(ee(i)&&b){let E=(e.boundTextCanvas.width-e.canvas.width)/2,g=0;t.drawImage(e.boundTextCanvas,E,g)}else{t.drawImage(e.canvas,0)}};',
    'var Fn=(e,t,n,r,o,i,a)=>{switch(e.type){case"freedraw":{if(he.generateElementShape(e,null),i.isExporting){let[d,c,l,U]=C(e,t),p=(d+l)/2+a.scrollX,m=(c+U)/2+a.scrollY,b=(l-d)/2-(e.x-d),E=(U-c)/2-(e.y-c);o.save(),o.translate(p,m),o.rotate(e.angle),o.translate(-b,-E),ni(e,r,o,i,a),o.restore()}else{let d=F1(e,n,i,a);if(!d)return;ya(d,o,i,a,n)}break}case"rectangle":case"arrow":case"image":case"text":{if(he.generateElementShape(e,i),i.isExporting){let[d,c,l,U]=C(e,t),p=(d+l)/2+a.scrollX,m=(c+U)/2+a.scrollY,b=(l-d)/2-(e.x-d),E=(U-c)/2-(e.y-c);o.save(),o.translate(p,m),A1(e,i,a)&&(o.filter="none");let g=oe(e,t);if(ee(e)&&g){let h=document.createElement("canvas"),x=h.getContext("2d");let I=_1.canvas(h);x.translate(-b,-E),ni(e,I,x,i,a),o.drawImage(h,0,0)}else ni(e,r,o,i,a);o.restore()}else{let d=F1(e,n,i,a);if(!d)return;let c=o.imageSmoothingEnabled;if(!a?.shouldCacheIgnoreZoom&&(!e.angle||od(e.angle))&&(o.imageSmoothingEnabled=!1),e.id===a.croppingElementId&&Ye(d.element)&&d.element.crop!==null){o.save(),o.globalAlpha=.1;let l=K1(N1(d.element,t),n,a.zoom,i,a);l&&ya(l,o,i,a,n),o.restore()}ya(d,o,i,a,n),o.imageSmoothingEnabled=c}break}}};',
    'var os={naturalWidth:16,naturalHeight:16,tag:"elementLinkSvg"},rs={naturalWidth:16,naturalHeight:16,tag:"regularLinkSvg"};',
    'var ap={regularLink:null,elementLink:null},sp=(e,t,n,r)=>{let b=e.kind,l=16,U=16,E=ap[b];if(!E||E.zoom!==n.zoom.value){E=Object.assign(document.createElement("canvas"),{zoom:n.zoom.value}),E.width=l*window.devicePixelRatio*n.zoom.value,E.height=U*window.devicePixelRatio*n.zoom.value,ap[b]=E;let g=E.getContext("2d");g.scale(window.devicePixelRatio*n.zoom.value,window.devicePixelRatio*n.zoom.value),g.fillStyle="#fff",g.fillRect(0,0,l,U),b==="elementLink"?g.drawImage(os,0,0,l,U):g.drawImage(rs,0,0,l,U),g.restore()}t.drawImage(E,0,0,l,U)};',
  ].join('\n');

  const patched = `${patchExcalidrawCanvasChunk(fixture)}\nreturn { Xe, Fn, rp, Nn, sp, ap, os, rs };`;

  class FakeCtx {
    #fill = '#000000';
    #stroke = '#000000';
    filter = 'none';
    globalAlpha = 1;
    imageSmoothingEnabled = true;
    canvas: FakeCanvas;
    filledRects: string[] = [];
    drawnImages: Array<{ img: unknown; args: unknown[]; filter: string }> = [];
    pixels: Uint8ClampedArray = new Uint8ClampedArray([25, 113, 194, 255]);
    constructor(canvas: FakeCanvas) {
      this.canvas = canvas;
    }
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
    setTransform() {}
    scale() {}
    clearRect() {}
    save() {}
    restore() {}
    translate() {}
    rotate() {}
    fillRect() {
      this.filledRects.push(this.#fill);
    }
    drawImage(img: unknown, ...args: unknown[]) {
      this.drawnImages.push({ img, args, filter: this.filter });
    }
    getImageData() {
      return { data: this.pixels };
    }
    putImageData(id: { data: Uint8ClampedArray }) {
      this.pixels = id.data;
    }
  }
  type FakeCanvas = {
    width: number;
    height: number;
    isConnected: boolean;
    attrs: Record<string, string>;
    setAttrCount: number;
    getAttribute: (name: string) => string | null;
    setAttribute: (name: string, value: string) => void;
    getContext: () => FakeCtx;
  };
  const makeCanvas = (w = 300, h = 150): FakeCanvas => {
    const attrs: Record<string, string> = {};
    const c: FakeCanvas = {
      width: w,
      height: h,
      isConnected: true,
      attrs,
      setAttrCount: 0,
      getAttribute(name: string) {
        return attrs[name] ?? null;
      },
      setAttribute(name: string, value: string) {
        c.setAttrCount++;
        attrs[name] = value;
      },
      getContext() {
        return ctx;
      },
    };
    const ctx = new FakeCtx(c);
    return c;
  };

  const created: FakeCanvas[] = [];
  const docFonts = Object.assign(new Set<{ family: string; uri?: string }>(), {
    check: () => false,
  });
  const docDataset: Record<string, string> = {};
  const document = {
    fonts: docFonts,
    documentElement: { dataset: docDataset },
    createElement(tag: string) {
      expect(tag).toBe('canvas');
      const c = makeCanvas();
      created.push(c);
      return c;
    },
  };
  const window = { document, devicePixelRatio: 2 };
  const drawnDirect: Array<Record<string, unknown>> = [];
  const loadFontCalls: Array<{ families: number[]; chars: Record<string, string> }> = [];
  const onLoadedCalls: unknown[][] = [];

  const deps = {
    document,
    window,
    drawnDirect,
    loadFontCalls,
    onLoadedCalls,
    _1: { canvas: (c: FakeCanvas) => ({ ctx: c.getContext() }) },
    ee: (e: { type?: string } | null) => e?.type === 'arrow',
    oe: (e: { boundText?: unknown }) => e.boundText ?? null,
    Ye: (e: { type?: string }) => e.type === 'image',
    At: (e: { type?: string }) => e.type === 'image',
    k: (e: { type?: string }) => e.type === 'text',
    Po: (s: string) => s.includes('\u0627'),
    Fm: () => {},
    it: () => 0,
    Sd: (s: string) => /[\u4e00-\u9fff]/.test(s),
    qe: () => null,
    O1: () => false,
    od: () => false,
    N1: (e: unknown) => e,
    z: { getBoundTextElementPosition: () => ({ x: 0, y: 0 }) },
    A1: (e: { type?: string }, _i: unknown, a: { theme: string }) =>
      e.type === 'image' && a.theme === 'dark',
    C: (e: { x: number; y: number; width: number; height: number }) => [
      e.x,
      e.y,
      e.x + e.width,
      e.y + e.height,
    ],
  };

  const { Xe, Fn, rp, Nn, sp, ap, rs } = new Function(...Object.keys(deps), patched)(
    ...Object.values(deps),
  ) as {
    Xe: { destroy: () => void };
    Fn: (...args: unknown[]) => void;
    rp: (args: {
      canvas: FakeCanvas;
      scale: number;
      normalizedWidth: number;
      normalizedHeight: number;
      theme: string;
      isExporting: boolean;
      viewBackgroundColor: string;
    }) => FakeCtx;
    Nn: {
      new (scene: { triggerUpdate: () => void }): { onLoaded: (f: unknown[]) => void };
      registered: Map<number, unknown>;
      loadFontFaces: (t: number[], n: Record<number, Set<string>>) => Promise<unknown[]>;
      generateFontFaceDeclarations: (text: string) => Promise<number[]>;
    };
    sp: (
      e: { kind: 'regularLink' | 'elementLink' },
      t: FakeCtx,
      n: Record<string, unknown>,
      r: unknown,
    ) => void;
    ap: { regularLink: FakeCanvas | null; elementLink: FakeCanvas | null };
    rs: { naturalWidth: number; naturalHeight: number; tag: string };
  };

  // 0. DARK_COLOR_RUNTIME eagerly stamps data-neuron-dark-canvas="1" at module eval time, before any canvas draws.
  expect(docDataset.neuronDarkCanvas).toBe('1');
  // Clearing it verifies __neuronSetDarkCanvas also keeps its fallback guard.
  delete docDataset.neuronDarkCanvas;

  let sceneUpdates = 0;
  new Nn({ triggerUpdate: () => sceneUpdates++ });

  // 1. Dark-Appearance on-screen static canvas: sets neuronDarkCanvas, transforms colours, never touches ctx.filter.
  const mainCanvas = makeCanvas(800, 600);
  const ctx = rp({
    canvas: mainCanvas,
    scale: 2,
    normalizedWidth: 400,
    normalizedHeight: 300,
    theme: 'dark',
    isExporting: false,
    viewBackgroundColor: 'transparent',
  });
  expect(docDataset.neuronDarkCanvas).toBe('1');
  expect(ctx.filter).toBe('none');
  expect(ctx.filledRects).toEqual(['transparent']);

  const pngImg = { naturalWidth: 10, naturalHeight: 10, tag: 'png' };
  const svgImg = { naturalWidth: 24, naturalHeight: 24, tag: 'svg' };
  const renderConfig = {
    isExporting: false,
    imageCache: new Map([
      ['f1', { image: pngImg, mimeType: 'image/png' }],
      ['f2', { image: svgImg, mimeType: 'image/svg+xml' }],
    ]),
  };
  const darkState = {
    scrollX: 0,
    scrollY: 0,
    zoom: { value: 1 },
    theme: 'dark',
    croppingElementId: null,
  };

  Fn(
    {
      id: 'r1',
      type: 'rectangle',
      x: 0,
      y: 0,
      width: 40,
      height: 20,
      angle: 0,
      strokeColor: '#1e1e1e',
      backgroundColor: '#ff0000',
    },
    null,
    null,
    null,
    ctx,
    renderConfig,
    darkState,
  );
  Fn(
    {
      id: 'img1',
      type: 'image',
      fileId: 'f1',
      x: 0,
      y: 0,
      width: 40,
      height: 20,
      angle: 0,
      scale: [1, 1],
    },
    null,
    null,
    null,
    ctx,
    renderConfig,
    darkState,
  );
  expect(created).toHaveLength(0);
  expect(drawnDirect).toEqual([
    {
      id: 'r1',
      fill: 'rgb(255, 144, 144)',
      stroke: 'rgb(211, 211, 211)',
      filter: 'none',
    },
  ]);
  // Non-SVG PNG photo draws with zero filter (true un-inverted colours!).
  expect(ctx.drawnImages[0]).toMatchObject({ img: pngImg, filter: 'none' });

  // 2. Dark-Appearance SVG scaled up to 200x200 at DPR=2 rasterizes at sharp resolution & scales source rect.
  Fn(
    {
      id: 'svg1',
      type: 'image',
      fileId: 'f2',
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      angle: 0,
      scale: [1, 1],
    },
    null,
    null,
    null,
    ctx,
    renderConfig,
    darkState,
  );
  const darkSvgCanvas = ctx.drawnImages[1]!.img as FakeCanvas;
  expect(darkSvgCanvas).not.toBe(svgImg);
  expect(darkSvgCanvas.width).toBeGreaterThanOrEqual(400);
  // Source width/height passed to drawImage must match the upscaled dark canvas, not 24x24.
  expect(ctx.drawnImages[1]!.args.slice(0, 4)).toEqual([
    0,
    0,
    darkSvgCanvas.width,
    darkSvgCanvas.height,
  ]);

  // 3. Dark-Appearance link badges render through __neuronDarkImage and clear on Xe.destroy().
  sp({ kind: 'regularLink' }, ctx, darkState, null);
  const linkBadge = ap.regularLink!;
  expect(linkBadge).not.toBeNull();
  expect(linkBadge.getContext().filledRects).toEqual(['rgb(18, 18, 18)']);
  expect(linkBadge.getContext().drawnImages[0]!.img).not.toBe(rs);

  // 4. Direct-draw text skips redundant dir setAttribute writes when dir already matches.
  mainCanvas.setAttrCount = 0;
  Fn(
    {
      id: 't1',
      type: 'text',
      text: 'Hello',
      fontFamily: 5,
      x: 0,
      y: 0,
      width: 50,
      height: 20,
      angle: 0,
      strokeColor: '#000',
    },
    null,
    null,
    null,
    ctx,
    renderConfig,
    darkState,
  );
  Fn(
    {
      id: 't2',
      type: 'text',
      text: 'World',
      fontFamily: 5,
      x: 0,
      y: 0,
      width: 50,
      height: 20,
      angle: 0,
      strokeColor: '#000',
    },
    null,
    null,
    null,
    ctx,
    renderConfig,
    darkState,
  );
  expect(mainCanvas.setAttrCount).toBe(1);
  expect(mainCanvas.attrs.dir).toBe('ltr');
  Fn(
    {
      id: 't3',
      type: 'text',
      text: '\u0627',
      fontFamily: 5,
      x: 0,
      y: 0,
      width: 50,
      height: 20,
      angle: 0,
      strokeColor: '#000',
    },
    null,
    null,
    null,
    ctx,
    renderConfig,
    darkState,
  );
  expect(mainCanvas.setAttrCount).toBe(2);
  expect(mainCanvas.attrs.dir).toBe('rtl');

  // 5. Interactive CJK typing: skips non-Excalifont families (Helvetica), registers Xiaolai once for Excalifont, loads later CJK subsets too, and triggers Fonts.onLoaded redraw!
  expect(Nn.registered.has(100)).toBe(false);
  Fn(
    {
      id: 'cjk-helv',
      type: 'text',
      text: '你好',
      fontFamily: 2,
      x: 0,
      y: 0,
      width: 50,
      height: 20,
      angle: 0,
      strokeColor: '#000',
    },
    null,
    null,
    null,
    ctx,
    renderConfig,
    darkState,
  );
  await Promise.resolve();
  expect(Nn.registered.has(100)).toBe(false);
  expect(loadFontCalls).toHaveLength(0);

  Fn(
    {
      id: 'cjk1',
      type: 'text',
      text: '你好',
      fontFamily: 5,
      x: 0,
      y: 0,
      width: 50,
      height: 20,
      angle: 0,
      strokeColor: '#000',
    },
    null,
    null,
    null,
    ctx,
    renderConfig,
    darkState,
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(Nn.registered.has(100)).toBe(true);
  expect(loadFontCalls).toHaveLength(1);
  expect(sceneUpdates).toBe(1);

  // Redrawing same CJK text does not re-invoke loadFontFaces.
  Fn(
    {
      id: 'cjk1',
      type: 'text',
      text: '你好',
      fontFamily: 5,
      x: 0,
      y: 0,
      width: 50,
      height: 20,
      angle: 0,
      strokeColor: '#000',
    },
    null,
    null,
    null,
    ctx,
    renderConfig,
    darkState,
  );
  await Promise.resolve();
  expect(loadFontCalls).toHaveLength(1);

  // Typing new CJK characters from another subset loads them and triggers redraw even though Xiaolai is already registered!
  Fn(
    {
      id: 'cjk2',
      type: 'text',
      text: '世界',
      fontFamily: 5,
      x: 0,
      y: 0,
      width: 50,
      height: 20,
      angle: 0,
      strokeColor: '#000',
    },
    null,
    null,
    null,
    ctx,
    renderConfig,
    darkState,
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(loadFontCalls).toHaveLength(2);
  expect(sceneUpdates).toBe(2);

  // 6. Arrow with bound text + Xe.destroy() zeroes element canvases, link badges, AND dark SVG canvases.
  const arrowWithText = {
    id: 'a1',
    type: 'arrow',
    x: 0,
    y: 0,
    width: 40,
    height: 20,
    angle: 0,
    strokeColor: '#000000',
    boundText: { version: 1 },
  };
  const beforeArrow = created.length;
  Fn(arrowWithText, null, null, null, ctx, renderConfig, darkState);
  expect(created.length - beforeArrow).toBe(2);
  Fn(arrowWithText, null, null, null, ctx, renderConfig, { ...darkState, zoom: { value: 0.5 } });
  expect(created[beforeArrow]!.width).toBe(0);
  expect(created[beforeArrow + 1]!.width).toBe(0);
  Xe.destroy();
  expect(created[beforeArrow + 2]!.width).toBe(0);
  expect(created[beforeArrow + 3]!.width).toBe(0);
  expect(linkBadge.width).toBe(0);
  expect(ap.regularLink).toBeNull();
  expect(darkSvgCanvas.width).toBe(0);
});

test('patched index lazy-sizes interactive canvas to 0x0 when idle and restores on selection/drag', () => {
  const fixture = [
    'var Cs=(e,i)=>[e.width/i,e.height/i],Is=({canvas:e,theme:o})=>{calls.push({w:e.width,h:e.height,theme:o});return{save(){},restore(){},scale(){},translate(){}}},V1=()=>{},sv=()=>{};',
    'var Z1=({canvas:e,elementsMap:o,visibleElements:t,selectedElements:r,allElementsMap:n,scale:i,appState:a,renderConfig:l,device:s})=>{if(e===null)return{atLeastOneVisibleElement:!1,elementsMap:o};let[c,m]=Cs(e,i),d=Is({canvas:e,scale:i,normalizedWidth:c,normalizedHeight:m});V1(d,a),sv({context:d,renderConfig:l,appState:a,normalizedWidth:c,normalizedHeight:m});let h;return{scrollBars:h,atLeastOneVisibleElement:t.length>0,elementsMap:o}};',
    'var sT=({canvas:e,rc:o,newElement:t,elementsMap:r,allElementsMap:n,scale:i,appState:a,renderConfig:l})=>{if(e){let[s,c]=Cs(e,i),m=Is({canvas:e,scale:i,normalizedWidth:s,normalizedHeight:c});}};',
    'var L5=e=>_5("canvas",{className:"excalidraw__canvas interactive",style:{width:e.appState.width,height:e.appState.height,cursor:e.appState.viewModeEnabled?we.GRAB:we.AUTO},width:e.appState.width*e.scale,height:e.appState.height*e.scale,ref:e.handleCanvasRef});',
    'var P5=e=>{let n=e.canvas,i=`${e.appState.width}px`,a=`${e.appState.height}px`;n.style.width!==i&&(n.style.width=i),n.style.height!==a&&(n.style.height=a);let l=e.appState.width*e.scale,s=e.appState.height*e.scale;n.width!==l&&(n.width=l),n.height!==s&&(n.height=s),Kx({canvas:n});};',
    'var Q1=e=>({zoom:e.zoom,scrollX:e.scrollX,scrollY:e.scrollY,width:e.width,height:e.height,theme:e.theme});',
    'class App{constructor(t){this.state={width:window.innerWidth,height:window.innerHeight},this.id=Q5(),this.library=new Ov(this),this.actionManager=new $c(this.syncActionResult,()=>this.state,()=>this.scene.getElementsIncludingDeleted(),this),this.scene=new bo,this.canvas=document.createElement("canvas"),this.props=t}init(t){let r=Rm(t,null,null,{repairBindings:!0});r.appState={...r.appState,theme:this.props.theme||r.appState.theme,isLoading:!1};return r}componentWillUnmount(){window.launchQueue?.setConsumer(()=>{}),this.renderer.destroy(),this.unmounted=!0}}',
    'return { Z1, sT, L5, P5, Q1, App };',
  ].join('\n');

  const patched = patchExcalidrawIndex(fixture);
  const calls: Array<{ w: number; h: number; theme?: string }> = [];
  let staticRenders = 0;
  let restoreCalls = 0;
  const deps = {
    calls,
    window: { innerWidth: 1100, innerHeight: 750 },
    document: { createElement: () => ({ width: 300, height: 150, style: {} }) },
    we: { GRAB: 'grab', AUTO: '' },
    _5: (_tag: string, props: Record<string, unknown>) => props,
    Kx: () => {
      staticRenders++;
    },
    Q5: () => 'id',
    Ov: class {},
    $c: class {},
    bo: class {},
    Rm: (t: unknown) => {
      restoreCalls++;
      return { elements: [], appState: { theme: 'light' }, files: {}, raw: t };
    },
  };

  const { Z1, L5, P5, Q1, App } = new Function(...Object.keys(deps), patched)(
    ...Object.values(deps),
  ) as {
    Z1: (args: Record<string, unknown>) => {
      atLeastOneVisibleElement: boolean;
      elementsMap: Map<string, unknown>;
    };
    L5: (e: {
      appState: { width: number; height: number; viewModeEnabled: boolean };
      scale: number;
    }) => {
      width: number;
      height: number;
      style: { width: number; height: number };
    };
    P5: (e: {
      canvas: { width: number; height: number; style: { width?: string; height?: string } };
      appState: { width: number; height: number; isLoading: boolean };
      scale: number;
    }) => void;
    Q1: (e: Record<string, unknown>) => Record<string, unknown>;
    App: new (props: Record<string, unknown>) => {
      state: { width: number; height: number; offsetLeft?: number; offsetTop?: number };
      canvas: { width: number; height: number };
      init: (t: Record<string, unknown>) => {
        elements: unknown[];
        appState: Record<string, unknown>;
      };
    };
  };

  // InteractiveCanvas mounts at 0x0 pixel buffer while keeping full CSS box.
  const jsx = L5({ appState: { width: 834, height: 710, viewModeEnabled: false }, scale: 2 });
  expect(jsx.width).toBe(0);
  expect(jsx.height).toBe(0);
  expect(jsx.style.width).toBe(834);
  expect(jsx.style.height).toBe(710);

  // Idle Z1 keeps interactive canvas 0x0 and still reports visible elements.
  const interactive = { width: 0, height: 0 };
  const idleState = {
    width: 834,
    height: 710,
    theme: 'dark',
    suggestedBindings: [],
    searchMatches: [],
    snapLines: [],
    selectedGroupIds: {},
  };
  const idleConfig = {
    remoteSelectedElementIds: new Map(),
    remotePointerViewportCoords: new Map(),
    renderScrollbars: false,
  };
  const resIdle = Z1({
    canvas: interactive,
    elementsMap: new Map([['e1', {}]]),
    visibleElements: [{}],
    selectedElements: [],
    allElementsMap: new Map(),
    scale: 2,
    appState: idleState,
    renderConfig: idleConfig,
    device: {},
  });
  expect(resIdle.atLeastOneVisibleElement).toBe(true);
  expect(interactive).toEqual({ width: 0, height: 0 });
  expect(calls).toHaveLength(0);

  // Active Z1 (selection) sizes interactive canvas to 1668x1420 and passes dark theme.
  Z1({
    canvas: interactive,
    elementsMap: new Map([['e1', {}]]),
    visibleElements: [{}],
    selectedElements: [{ id: 'e1' }],
    allElementsMap: new Map(),
    scale: 2,
    appState: idleState,
    renderConfig: idleConfig,
    device: {},
  });
  expect(interactive).toEqual({ width: 1668, height: 1420 });
  expect(calls).toEqual([{ w: 1668, h: 1420, theme: 'dark' }]);

  // Returning to idle immediately zeroes interactive canvas back to 0x0.
  Z1({
    canvas: interactive,
    elementsMap: new Map([['e1', {}]]),
    visibleElements: [{}],
    selectedElements: [],
    allElementsMap: new Map(),
    scale: 2,
    appState: idleState,
    renderConfig: idleConfig,
    device: {},
  });
  expect(interactive).toEqual({ width: 0, height: 0 });
  expect(calls).toHaveLength(1);

  // App constructor uses initialData viewport & 0x0 initial static canvas; P5 skips while isLoading; Q1 tracks isLoading.
  const app = new App({
    theme: 'dark',
    initialData: { appState: { width: 834, height: 710 } },
  });
  expect(app.state.width).toBe(834);
  expect(app.state.height).toBe(710);
  expect(app.canvas.width).toBe(0);
  expect(app.canvas.height).toBe(0);
  expect(Q1({ isLoading: true }).isLoading).toBe(true);

  const staticCanvas = { width: 0, height: 0, style: {} };
  P5({ canvas: staticCanvas, appState: { width: 834, height: 710, isLoading: true }, scale: 2 });
  expect(staticCanvas.width).toBe(0);
  expect(staticRenders).toBe(0);

  P5({ canvas: staticCanvas, appState: { width: 834, height: 710, isLoading: false }, scale: 2 });
  expect(staticCanvas.width).toBe(1668);
  expect(staticCanvas.height).toBe(1420);
  expect(staticRenders).toBe(1);

  // Pre-restored initialData skips duplicate restore(); spoofed string property cannot bypass restore().
  app.init({
    [NEURON_RESTORED]: true,
    elements: [{ id: 'x' }],
    appState: { theme: 'light' },
    files: {},
  });
  expect(restoreCalls).toBe(0);
  app.init({ __neuronRestored: true, elements: [], appState: {} });
  expect(restoreCalls).toBe(1);
  app.init({ elements: [], appState: {} });
  expect(restoreCalls).toBe(2);
});
