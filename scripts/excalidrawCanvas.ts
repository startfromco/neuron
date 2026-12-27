/**
 * Build-time fixes for `@excalidraw/excalidraw` 0.18.1's offscreen element canvas explosion (#131, #132):
 *
 * 1. `renderElement` (`Fn`) normally allocates an offscreen `<canvas>` per visible element (2,000+
 *    canvases on a 1,000-element Drawing = ~187 MB of GPU IOSurfaces + ~75 MB Renderer memory and
 *    ~80–160 ms per open). Because `ShapeCache` already caches every element's RoughJS paths, we
 *    draw elements directly onto the static canvas (using Excalidraw's own direct-draw math),
 *    falling back to `elementWithCanvasCache` only for arrows with bound text (which need an
 *    offscreen `clearRect` cutout behind the label) and images actively being cropped.
 * 2. When `generateElementWithCanvas` (`K1`) does run, `boundTextCanvas` is only allocated when
 *    `ee(e) && b` (never an unused 300×150 canvas).
 * 3. Replaced, invalidated, and unmounted offscreen canvases — plus the display canvases on unmount —
 *    zero `width` and `height` immediately so Chromium releases their backing buffers without
 *    waiting for a major Oilpan GC sweep.
 *
 * Every replacement requires an exact unique match and throws loudly if an Excalidraw upgrade
 * changes the bundle shape so the fix can never silently stop applying.
 */
import type { Plugin } from 'vite';

const replaceOnce = (code: string, from: string, to: string, label: string): string => {
  const first = code.indexOf(from);
  if (first === -1)
    throw new Error(`@excalidraw/excalidraw canvas patch failed: missing ${label} pattern`);
  if (code.indexOf(from, first + from.length) !== -1)
    throw new Error(`@excalidraw/excalidraw canvas patch failed: multiple ${label} matches`);
  return code.slice(0, first) + to + code.slice(first + from.length);
};

const CANVAS_HELPERS = `
var __neuronElementCanvases;
function __neuronZeroCanvas(c){if(c){c.width=0;c.height=0}}
function __neuronTrackElementCanvas(e){__neuronElementCanvases??=new Set;if(e.canvas)__neuronElementCanvases.add(new WeakRef(e.canvas));if(e.boundTextCanvas)__neuronElementCanvases.add(new WeakRef(e.boundTextCanvas))}
function __neuronReleaseElementCanvas(e){if(!e)return;__neuronZeroCanvas(e.canvas);__neuronZeroCanvas(e.boundTextCanvas)}
function __neuronClearElementCanvases(){if(!__neuronElementCanvases)return;for(var r of __neuronElementCanvases)__neuronZeroCanvas(r.deref());__neuronElementCanvases.clear()}
`;

/** Patches Excalidraw's prod chunk containing `renderElement`, `generateElementWithCanvas`, and `elementWithCanvasCache`. */
export function patchExcalidrawCanvasChunk(code: string): string {
  let out = code;
  out = replaceOnce(
    out,
    'let b=oe(e,t),E=document.createElement("canvas"),g=E.getContext("2d");if(ee(e)&&b){',
    'let b=oe(e,t),E=null;if(ee(e)&&b){E=document.createElement("canvas");let g=E.getContext("2d");',
    'generateElementWithCanvas boundTextCanvas',
  );
  out = replaceOnce(
    out,
    'let b=oe(i,o);if(ee(i)&&b){let E=(e.boundTextCanvas.width-e.canvas.width)/2,',
    'let b=oe(i,o);if(ee(i)&&b&&e.boundTextCanvas){let E=(e.boundTextCanvas.width-e.canvas.width)/2,',
    'drawElementFromCanvas boundTextCanvas guard',
  );
  out = replaceOnce(
    out,
    'case"freedraw":{if(he.generateElementShape(e,null),i.isExporting){let[d,c,l,U]=C(e,t),p=(d+l)/2+a.scrollX,m=(c+U)/2+a.scrollY,b=(l-d)/2-(e.x-d),E=(U-c)/2-(e.y-c);o.save(),o.translate(p,m),o.rotate(e.angle),o.translate(-b,-E),ni(e,r,o,i,a),o.restore()}else{let d=F1(e,n,i,a);if(!d)return;ya(d,o,i,a,n)}break}',
    'case"freedraw":{he.generateElementShape(e,null);let[d,c,l,U]=C(e,i.isExporting?t:n),p=(d+l)/2+a.scrollX,m=(c+U)/2+a.scrollY,b=(l-d)/2-(e.x-d),E=(U-c)/2-(e.y-c);o.save(),o.translate(p,m),o.rotate(e.angle),o.translate(-b,-E),ni(e,r,o,i,a),o.restore();break}',
    'renderElement freedraw direct draw',
  );
  out = replaceOnce(
    out,
    '}else{let d=F1(e,n,i,a);if(!d)return;let c=o.imageSmoothingEnabled;if(!a?.shouldCacheIgnoreZoom&&(!e.angle||od(e.angle))&&(o.imageSmoothingEnabled=!1),e.id===a.croppingElementId&&Ye(d.element)&&d.element.crop!==null){o.save(),o.globalAlpha=.1;let l=K1(N1(d.element,t),n,a.zoom,i,a);l&&ya(l,o,i,a,n),o.restore()}ya(d,o,i,a,n),o.imageSmoothingEnabled=c}break}',
    '}else if(ee(e)&&oe(e,n)||e.id===a.croppingElementId&&Ye(e)&&e.crop!==null){let d=F1(e,n,i,a);if(!d)return;let c=o.imageSmoothingEnabled;if(!a?.shouldCacheIgnoreZoom&&(!e.angle||od(e.angle))&&(o.imageSmoothingEnabled=!1),e.id===a.croppingElementId&&Ye(d.element)&&d.element.crop!==null){o.save(),o.globalAlpha=.1;let l=K1(N1(d.element,t),n,a.zoom,i,a);l&&(ya(l,o,i,a,n),__neuronReleaseElementCanvas(l)),o.restore()}ya(d,o,i,a,n),o.imageSmoothingEnabled=c}else{let[d,c,l,U]=C(e,n),p=(d+l)/2+a.scrollX,m=(c+U)/2+a.scrollY,b=(l-d)/2-(e.x-d),E=(U-c)/2-(e.y-c);if(k(e)){let h=qe(e,n);if(ee(h)){let x=z.getBoundTextElementPosition(h,e,n);b=(l-d)/2-(x.x-d),E=(U-c)/2-(x.y-c)}}o.save(),o.translate(p,m),A1(e,i,a)&&(o.filter=Ia),o.rotate(e.angle),"scale"in e&&!O1(e,i)&&o.scale(e.scale[0],e.scale[1]),o.translate(-b,-E),ni(e,r,o,i,a),o.restore()}break}',
    'renderElement direct draw',
  );
  out = replaceOnce(
    out,
    'P(Xe,"destroy",()=>{Xe.cache=new WeakMap}),P(Xe,"generateElementShape",(t,n)=>{let r=n?.isExporting?void 0:Xe.get(t);if(r!==void 0)return r;Jo.delete(t);',
    'P(Xe,"destroy",()=>{Xe.cache=new WeakMap,__neuronClearElementCanvases(),Jo=new WeakMap}),P(Xe,"generateElementShape",(t,n)=>{let r=n?.isExporting?void 0:Xe.get(t);if(r!==void 0)return r;__neuronReleaseElementCanvas(Jo.get(t)),Jo.delete(t);',
    'ShapeCache destroy and invalidate',
  );
  out = replaceOnce(
    out,
    'let U=K1(e,t,o,n,r);return U?(Jo.set(e,U),U):null',
    'let U=K1(e,t,o,n,r);return __neuronReleaseElementCanvas(i),U?(__neuronTrackElementCanvas(U),Jo.set(e,U),U):(Jo.delete(e),null)',
    'elementWithCanvasCache replacement',
  );
  return out + CANVAS_HELPERS;
}

/** Patches Excalidraw's prod `index.js` so `componentWillUnmount` zeroes its display canvases. */
export function patchExcalidrawIndex(code: string): string {
  return replaceOnce(
    code,
    'componentWillUnmount(){window.launchQueue?.setConsumer(()=>{}),this.renderer.destroy(),',
    'componentWillUnmount(){window.launchQueue?.setConsumer(()=>{}),this.renderer.destroy(),this.canvas&&(this.canvas.width=0,this.canvas.height=0),this.interactiveCanvas&&(this.interactiveCanvas.width=0,this.interactiveCanvas.height=0),',
    'Excalidraw App componentWillUnmount',
  );
}

const PROD_FILE = /@excalidraw\/excalidraw\/dist\/prod\/[^/]+\.js(?:\?|$)/;

/** Vite plugin applying the Excalidraw offscreen canvas fixes and verifying both ran on build. */
export function excalidrawCanvasPlugin(): Plugin {
  let isBuild = false;
  let patchedChunk = false;
  let patchedIndex = false;

  return {
    name: 'excalidraw-canvas-patch',
    configResolved(config) {
      isBuild = config.command === 'build';
    },
    buildStart() {
      patchedChunk = false;
      patchedIndex = false;
    },
    transform(code, id) {
      const normalized = id.replaceAll('\\', '/');
      if (!PROD_FILE.test(normalized)) return null;
      if (normalized.endsWith('/index.js') || normalized.includes('/index.js?')) {
        patchedIndex = true;
        return { code: patchExcalidrawIndex(code), map: null };
      }
      if (code.includes('boundTextCanvas')) {
        patchedChunk = true;
        return { code: patchExcalidrawCanvasChunk(code), map: null };
      }
      return null;
    },
    buildEnd(error) {
      if (!isBuild || error) return;
      if (!patchedChunk || !patchedIndex)
        throw new Error(
          `@excalidraw/excalidraw canvas patch did not match during build (chunk=${patchedChunk}, index=${patchedIndex})`,
        );
    },
  };
}
