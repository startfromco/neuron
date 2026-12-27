/**
 * Build-time fixes for `@excalidraw/excalidraw` 0.18.1's GPU and Renderer memory footprint (#131, #132):
 *
 * 1. Direct-draw elements onto the static canvas from `ShapeCache`, falling back to
 *    `elementWithCanvasCache` only for arrows with bound text and images actively being cropped,
 *    and immediately zeroing evicted/unmounted offscreen and display canvases.
 * 2. Pure-JS dark-mode colour transform (exact W3C `invert(0.93) hue-rotate(180deg)` 3×3 RGB
 *    matrix) replacing CSS `filter` on `.excalidraw__canvas` (and never touching `ctx.filter`,
 *    which crashes Skia Graphite in Electron 45) so Chromium promotes canvas IOSurfaces directly
 *    to CoreAnimation overlays without allocating filtered render-pass surfaces.
 * 3. Lazy-size `excalidraw__canvas interactive` backing pixel buffer to `0×0` while idle (keeping
 *    CSS `style.width`/`style.height` intact for pointer hit-testing) and restoring on demand
 *    whenever any interactive overlay draws.
 * 4. Defer registering Excalidraw's 209 `Xiaolai` CJK `FontFace`s (12.08 MB on disk) until a
 *    Drawing or edited text actually contains CJK/Xiaolai characters.
 * 5. Size Excalidraw's initial `appState` from `initialData.appState` viewport, skip static canvas
 *    allocation/drawing while `isLoading` is true, and skip the redundant second `restore()` pass.
 *
 * Every replacement requires an exact unique match and throws loudly if an Excalidraw upgrade
 * changes the bundle shape so no fix can silently stop applying.
 */
import type { Plugin } from 'vite';
import { NEURON_RESTORED } from '../src/shared/notebook';
import { DARK_COLOR_RUNTIME } from './excalidrawDarkColor';
import { INTERACTIVE_CANVAS_RUNTIME, XIAOLAI_FONT_RUNTIME } from './excalidrawHelpers';

const replaceOnce = (code: string, from: string, to: string, label: string): string => {
  const first = code.indexOf(from);
  if (first === -1)
    throw new Error(`@excalidraw/excalidraw canvas patch failed: missing ${label} pattern`);
  if (code.indexOf(from, first + from.length) !== -1)
    throw new Error(`@excalidraw/excalidraw canvas patch failed: multiple ${label} matches`);
  return code.slice(0, first) + to + code.slice(first + from.length);
};

const CANVAS_HELPERS = `
var __neuronElementCanvases,__neuronFontsInstances,__neuronXiaolaiChars;
function __neuronZeroCanvas(c){if(c){c.width=0;c.height=0}}
function __neuronTrackElementCanvas(e){__neuronElementCanvases??=new Set;if(e.canvas)__neuronElementCanvases.add(new WeakRef(e.canvas));if(e.boundTextCanvas)__neuronElementCanvases.add(new WeakRef(e.boundTextCanvas))}
function __neuronReleaseElementCanvas(e){if(!e)return;__neuronZeroCanvas(e.canvas);__neuronZeroCanvas(e.boundTextCanvas)}
function __neuronClearElementCanvases(){if(__neuronElementCanvases){for(var r of __neuronElementCanvases)__neuronZeroCanvas(r.deref());__neuronElementCanvases.clear()}if(typeof ap!=="undefined"&&ap){__neuronZeroCanvas(ap.regularLink);__neuronZeroCanvas(ap.elementLink);ap.regularLink=null;ap.elementLink=null}__neuronClearDarkImages()}
function __neuronEnsureXiaolai(){ne.registered.has(Un[Mn])||ne.register(Mn,Fr[Un[Mn]]??Fr[Ie.Excalifont],...b1)}
function __neuronTrackFonts(inst){__neuronFontsInstances??=new Set;__neuronFontsInstances.add(new WeakRef(inst))}
function __neuronNotifyFontsLoaded(loaded){if(!loaded||!loaded.length||!__neuronFontsInstances)return;for(var r of __neuronFontsInstances){var inst=r.deref();if(inst)inst.onLoaded(loaded);else __neuronFontsInstances.delete(r)}}
function __neuronMaybeLoadXiaolai(e){if(!__neuronTextNeedsXiaolai(e.text))return;var needReg=!Nn.registered.has(Un[Mn]);if(needReg)__neuronEnsureXiaolai();__neuronXiaolaiChars??=new Set;var re=__neuronGetXiaolaiRe(),missing=new Set;for(var ch of e.text){if(!re.test(ch))continue;var key=e.fontFamily+":"+ch;if(!__neuronXiaolaiChars.has(key))missing.add(ch)}if(!needReg&&!missing.size)return;for(var m of missing)__neuronXiaolaiChars.add(e.fontFamily+":"+m);var chars=Array.from(missing).join("");if(!needReg&&typeof window!=="undefined"&&window.document&&window.document.fonts&&typeof window.document.fonts.check==="function"&&typeof Ee==="function"&&window.document.fonts.check(Ee({fontFamily:e.fontFamily,fontSize:16}),chars))return;Nn.loadFontFaces([e.fontFamily],{[e.fontFamily]:missing.size?missing:new Set(e.text)}).then(__neuronNotifyFontsLoaded,function(){})}
`;

/** Patches Excalidraw's prod chunk containing `renderElement`, `bootstrapCanvas`, `Fonts`, and `ShapeCache`. */
export function patchExcalidrawCanvasChunk(code: string): string {
  let out = code;
  out = replaceOnce(
    out,
    'let m=_1.canvas(i);A1(e,r,o)&&(a.filter=Ia),ni(e,m,a,r,o),a.restore();',
    'let m=_1.canvas(i);__neuronSetDarkCanvas(a,o.theme===ke.DARK),ni(e,m,a,r,o),a.restore();',
    'generateElementWithCanvas dark mode',
  );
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
    'case"freedraw":{he.generateElementShape(e,null);let[d,c,l,U]=C(e,i.isExporting?t:n),p=(d+l)/2+a.scrollX,m=(c+U)/2+a.scrollY,b=(l-d)/2-(e.x-d),E=(U-c)/2-(e.y-c);o.save(),o.translate(p,m),o.rotate(e.angle),o.translate(-b,-E),ni(e,r&&r.ctx!==o?_1.canvas(o.canvas):r,o,i,a),o.restore();break}',
    'renderElement freedraw direct draw',
  );
  out = replaceOnce(
    out,
    'o.save(),o.translate(p,m),A1(e,i,a)&&(o.filter="none");',
    'o.save(),o.translate(p,m);',
    'renderElement export filter',
  );
  out = replaceOnce(
    out,
    'let I=_1.canvas(h);x.translate(-b,-E),ni(e,I,x,i,a),',
    'let I=_1.canvas(h);__neuronSetDarkCanvas(x,a.theme===ke.DARK),x.translate(-b,-E),ni(e,I,x,i,a),',
    'renderElement export boundText dark mode',
  );
  out = replaceOnce(
    out,
    '}else{let d=F1(e,n,i,a);if(!d)return;let c=o.imageSmoothingEnabled;if(!a?.shouldCacheIgnoreZoom&&(!e.angle||od(e.angle))&&(o.imageSmoothingEnabled=!1),e.id===a.croppingElementId&&Ye(d.element)&&d.element.crop!==null){o.save(),o.globalAlpha=.1;let l=K1(N1(d.element,t),n,a.zoom,i,a);l&&ya(l,o,i,a,n),o.restore()}ya(d,o,i,a,n),o.imageSmoothingEnabled=c}break}',
    '}else if(ee(e)&&oe(e,n)||e.id===a.croppingElementId&&Ye(e)&&e.crop!==null){let d=F1(e,n,i,a);if(!d)return;let c=o.imageSmoothingEnabled;if(!a?.shouldCacheIgnoreZoom&&(!e.angle||od(e.angle))&&(o.imageSmoothingEnabled=!1),e.id===a.croppingElementId&&Ye(d.element)&&d.element.crop!==null){o.save(),o.globalAlpha=.1;let l=K1(N1(d.element,t),n,a.zoom,i,a);l&&(ya(l,o,i,a,n),__neuronReleaseElementCanvas(l)),o.restore()}ya(d,o,i,a,n),o.imageSmoothingEnabled=c}else{let[d,c,l,U]=C(e,n),p=(d+l)/2+a.scrollX,m=(c+U)/2+a.scrollY,b=(l-d)/2-(e.x-d),E=(U-c)/2-(e.y-c);if(k(e)){let h=qe(e,n);if(ee(h)){let x=z.getBoundTextElementPosition(h,e,n);b=(l-d)/2-(x.x-d),E=(U-c)/2-(x.y-c)}}o.save(),o.translate(p,m),o.rotate(e.angle),"scale"in e&&!O1(e,i)&&o.scale(e.scale[0],e.scale[1]),o.translate(-b,-E),ni(e,r&&r.ctx!==o?_1.canvas(o.canvas):r,o,i,a),o.restore()}break}',
    'renderElement direct draw',
  );
  out = replaceOnce(
    out,
    'rp=({canvas:e,scale:t,normalizedWidth:n,normalizedHeight:r,theme:o,isExporting:i,viewBackgroundColor:a})=>{let s=e.getContext("2d");return s.setTransform(1,0,0,1,0,0),s.scale(t,t),i&&o===ke.DARK&&(s.filter=Io),typeof a=="string"?',
    'rp=({canvas:e,scale:t,normalizedWidth:n,normalizedHeight:r,theme:o,isExporting:i,viewBackgroundColor:a})=>{let s=e.getContext("2d");return __neuronSetDarkCanvas(s,o===ke.DARK),s.setTransform(1,0,0,1,0,0),s.scale(t,t),typeof a=="string"?',
    'bootstrapCanvas dark mode',
  );
  out = replaceOnce(
    out,
    'case"image":{let i=At(e)?r.imageCache.get(e.fileId)?.image:void 0;if(i!=null&&!(i instanceof Promise)){e.roundness&&n.roundRect&&(n.beginPath(),n.roundRect(0,0,e.width,e.height,it(Math.min(e.width,e.height),e)),n.clip());let{x:a,y:s,width:d,height:c}=e.crop?e.crop:{x:0,y:0,width:i.naturalWidth,height:i.naturalHeight};n.drawImage(i,a,s,d,c,0,0,e.width,e.height)}else Fm(e,n);break}',
    'case"image":{let i=At(e)?r.imageCache.get(e.fileId)?.image:void 0;if(i!=null&&!(i instanceof Promise)){e.roundness&&n.roundRect&&(n.beginPath(),n.roundRect(0,0,e.width,e.height,it(Math.min(e.width,e.height),e)),n.clip());let{x:a,y:s,width:d,height:c}=e.crop?e.crop:{x:0,y:0,width:i.naturalWidth,height:i.naturalHeight},__z=(window.devicePixelRatio||1)*(o.zoom?.value||1),__img=o.theme===ke.DARK&&r.imageCache.get(e.fileId)?.mimeType===H.svg?__neuronDarkImage(i,d>0?e.width*(i.naturalWidth/d)*__z:0,c>0?e.height*(i.naturalHeight/c)*__z:0):i,__sx=__img!==i?__img.width/i.naturalWidth:1,__sy=__img!==i?__img.height/i.naturalHeight:1;n.drawImage(__img,a*__sx,s*__sy,d*__sx,c*__sy,0,0,e.width,e.height)}else Fm(e,n);break}',
    'drawElementOnCanvas image dark mode',
  );
  out = replaceOnce(
    out,
    'default:if(k(e)){let i=Po(e.text),',
    'default:if(k(e)){__neuronMaybeLoadXiaolai(e);let i=Po(e.text),',
    'drawElementOnCanvas text Xiaolai on demand',
  );
  out = replaceOnce(
    out,
    'n.canvas.setAttribute("dir",i?"rtl":"ltr"),',
    '(n.canvas.getAttribute("dir")!==(i?"rtl":"ltr")&&n.canvas.setAttribute("dir",i?"rtl":"ltr")),',
    'drawElementOnCanvas text dir dedup',
  );
  out = replaceOnce(
    out,
    'if(!E||E.zoom!==n.zoom.value){E=Object.assign(document.createElement("canvas"),{zoom:n.zoom.value}),E.width=l*window.devicePixelRatio*n.zoom.value,E.height=U*window.devicePixelRatio*n.zoom.value,ap[b]=E;let g=E.getContext("2d");g.scale(window.devicePixelRatio*n.zoom.value,window.devicePixelRatio*n.zoom.value),g.fillStyle="#fff",g.fillRect(0,0,l,U),b==="elementLink"?g.drawImage(os,0,0,l,U):g.drawImage(rs,0,0,l,U),g.restore()}',
    'if(!E||E.zoom!==n.zoom.value||E.theme!==n.theme){__neuronZeroCanvas(E),E=Object.assign(document.createElement("canvas"),{zoom:n.zoom.value,theme:n.theme}),E.width=l*window.devicePixelRatio*n.zoom.value,E.height=U*window.devicePixelRatio*n.zoom.value,ap[b]=E;let g=E.getContext("2d");__neuronSetDarkCanvas(g,n.theme===ke.DARK),g.scale(window.devicePixelRatio*n.zoom.value,window.devicePixelRatio*n.zoom.value),g.fillStyle="#fff",g.fillRect(0,0,l,U);let __ic=b==="elementLink"?os:rs;g.drawImage(n.theme===ke.DARK?__neuronDarkImage(__ic,E.width,E.height):__ic,0,0,l,U),g.restore()}',
    'link icon dark mode',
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
  out = replaceOnce(
    out,
    'return ne.loadFontFaces(t,n)});this.scene=t}',
    'return ne.loadFontFaces(t,n)});this.scene=t,__neuronTrackFonts(this)}',
    'Fonts constructor track instance',
  );
  out = replaceOnce(
    out,
    'n("Virgil",...yc),n(Mn,...b1),n(Tn,...jd),ne._initialized=!0,t.registered',
    'n("Virgil",...yc),n(Tn,...jd),ne._initialized=!0,t.registered',
    'Fonts.init defer Xiaolai',
  );
  out = replaceOnce(
    out,
    'static async loadFontFaces(t,n){for(let{fontFaces:a,metadata:s}of ne.registered.values())',
    'static async loadFontFaces(t,n){__neuronHasXiaolaiChars(n)&&__neuronEnsureXiaolai();for(let{fontFaces:a,metadata:s}of ne.registered.values())',
    'Fonts.loadFontFaces Xiaolai on demand',
  );
  out = replaceOnce(
    out,
    'if(Sd(d)){let c=Un[Mn];r[c]=new Set(d),n.unshift(Un[Mn])}',
    'if(Sd(d)){__neuronEnsureXiaolai();let c=Un[Mn];r[c]=new Set(d),n.unshift(Un[Mn])}',
    'Fonts.generateFontFaceDeclarations Xiaolai on demand',
  );
  return out + CANVAS_HELPERS + DARK_COLOR_RUNTIME + XIAOLAI_FONT_RUNTIME;
}

/** Patches Excalidraw's prod `index.js` for lazy interactive canvas, dark theme propagation, initial viewport sizing, single restore, and unmount canvas release. */
export function patchExcalidrawIndex(code: string): string {
  let out = code;
  out = replaceOnce(
    out,
    'componentWillUnmount(){window.launchQueue?.setConsumer(()=>{}),this.renderer.destroy(),',
    'componentWillUnmount(){window.launchQueue?.setConsumer(()=>{}),this.renderer.destroy(),this.canvas&&(this.canvas.width=0,this.canvas.height=0),this.interactiveCanvas&&(this.interactiveCanvas.width=0,this.interactiveCanvas.height=0),',
    'Excalidraw App componentWillUnmount',
  );
  out = replaceOnce(
    out,
    'Z1=({canvas:e,elementsMap:o,visibleElements:t,selectedElements:r,allElementsMap:n,scale:i,appState:a,renderConfig:l,device:s})=>{if(e===null)return{atLeastOneVisibleElement:!1,elementsMap:o};let[c,m]=Cs(e,i),d=Is({canvas:e,scale:i,normalizedWidth:c,normalizedHeight:m});',
    'Z1=({canvas:e,elementsMap:o,visibleElements:t,selectedElements:r,allElementsMap:n,scale:i,appState:a,renderConfig:l,device:s})=>{if(e===null)return{atLeastOneVisibleElement:!1,elementsMap:o};if(!__neuronNeedsInteractive(r,a,l)){if(e.width||e.height){e.width=0,e.height=0}return{scrollBars:void 0,atLeastOneVisibleElement:t.length>0,elementsMap:o}}let __tw=Math.floor(a.width*i),__th=Math.floor(a.height*i);if(!__tw||!__th)return{scrollBars:void 0,atLeastOneVisibleElement:t.length>0,elementsMap:o};e.width!==__tw&&(e.width=__tw),e.height!==__th&&(e.height=__th);let[c,m]=Cs(e,i),d=Is({canvas:e,scale:i,normalizedWidth:c,normalizedHeight:m,theme:a.theme});',
    'renderInteractiveScene lazy sizing and dark theme',
  );
  out = replaceOnce(
    out,
    '_5("canvas",{className:"excalidraw__canvas interactive",style:{width:e.appState.width,height:e.appState.height,cursor:e.appState.viewModeEnabled?we.GRAB:we.AUTO},width:e.appState.width*e.scale,height:e.appState.height*e.scale,',
    '_5("canvas",{className:"excalidraw__canvas interactive",style:{width:e.appState.width,height:e.appState.height,cursor:e.appState.viewModeEnabled?we.GRAB:we.AUTO},width:0,height:0,',
    'InteractiveCanvas initial 0x0 pixel buffer',
  );
  out = replaceOnce(
    out,
    'sT=({canvas:e,rc:o,newElement:t,elementsMap:r,allElementsMap:n,scale:i,appState:a,renderConfig:l})=>{if(e){let[s,c]=Cs(e,i),m=Is({canvas:e,scale:i,normalizedWidth:s,normalizedHeight:c});',
    'sT=({canvas:e,rc:o,newElement:t,elementsMap:r,allElementsMap:n,scale:i,appState:a,renderConfig:l})=>{if(e){let[s,c]=Cs(e,i),m=Is({canvas:e,scale:i,normalizedWidth:s,normalizedHeight:c,theme:a.theme});',
    'renderNewElementScene dark theme',
  );
  out = replaceOnce(
    out,
    'n.style.width!==i&&(n.style.width=i),n.style.height!==a&&(n.style.height=a);let l=e.appState.width*e.scale,s=e.appState.height*e.scale;n.width!==l&&(n.width=l),n.height!==s&&(n.height=s),Kx(',
    'n.style.width!==i&&(n.style.width=i),n.style.height!==a&&(n.style.height=a);if(e.appState.isLoading)return;let l=e.appState.width*e.scale,s=e.appState.height*e.scale;n.width!==l&&(n.width=l),n.height!==s&&(n.height=s),Kx(',
    'StaticCanvas skip allocation while isLoading',
  );
  out = replaceOnce(
    out,
    'Q1=e=>({zoom:e.zoom,scrollX:e.scrollX,scrollY:e.scrollY,width:e.width,height:e.height,',
    'Q1=e=>({isLoading:e.isLoading,zoom:e.zoom,scrollX:e.scrollX,scrollY:e.scrollY,width:e.width,height:e.height,',
    'StaticCanvas memo track isLoading',
  );
  out = replaceOnce(
    out,
    'width:window.innerWidth,height:window.innerHeight},this.id=Q5(),this.library=new Ov(this),this.actionManager=new $c(this.syncActionResult,()=>this.state,()=>this.scene.getElementsIncludingDeleted(),this),this.scene=new bo,this.canvas=document.createElement("canvas"),',
    'width:t.initialData?.appState?.width||window.innerWidth,height:t.initialData?.appState?.height||window.innerHeight},this.id=Q5(),this.library=new Ov(this),this.actionManager=new $c(this.syncActionResult,()=>this.state,()=>this.scene.getElementsIncludingDeleted(),this),this.scene=new bo,this.canvas=Object.assign(document.createElement("canvas"),{width:0,height:0}),',
    'App constructor initial viewport and 0x0 static canvas',
  );
  out = replaceOnce(
    out,
    'let r=Rm(t,null,null,{repairBindings:!0});r.appState={...r.appState,theme:this.props.theme||r.appState.theme,',
    `let r=t?.${NEURON_RESTORED}?{...t,appState:{...t.appState,width:this.state.width,height:this.state.height,offsetLeft:this.state.offsetLeft,offsetTop:this.state.offsetTop}}:Rm(t,null,null,{repairBindings:!0});r.appState={...r.appState,theme:this.props.theme||r.appState.theme,`,
    'initializeScene skip duplicate restore',
  );
  return out + INTERACTIVE_CANVAS_RUNTIME;
}

const PROD_FILE = /@excalidraw\/excalidraw\/dist\/prod\/[^/]+\.js(?:\?|$)/;

/** Vite plugin applying the Excalidraw canvas/font/viewport patches and verifying both ran on build. */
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
