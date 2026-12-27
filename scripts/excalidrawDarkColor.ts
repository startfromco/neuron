/**
 * Pure-JS dark-mode colour transform for Excalidraw's 2D canvases (#131).
 *
 * Replaces `.excalidraw.theme--dark canvas { filter: invert(93%) hue-rotate(180deg); }` so Chromium
 * promotes the canvas IOSurfaces directly to CoreAnimation overlays without allocating filtered
 * render-pass surfaces, and without ever touching `ctx.filter` (which crashes Skia Graphite in
 * Electron 45).
 *
 * The single `DARK_COLOR_RUNTIME` string is both injected directly into Excalidraw's bundle at
 * build time (no `eval` in the renderer) and evaluated here for direct unit testing.
 */

const NAMED_COLORS =
  'aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,' +
  'bisque:ffe4c4,black:000000,blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,' +
  'burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,' +
  'cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b,' +
  'darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,' +
  'darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,' +
  'darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,' +
  'darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,' +
  'dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,' +
  'forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,' +
  'goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,' +
  'hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,' +
  'lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,' +
  'lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,' +
  'lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,' +
  'lightslategray:778899,lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0,' +
  'lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,mediumaquamarine:66cdaa,' +
  'mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371,' +
  'mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585,' +
  'midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,' +
  'navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,' +
  'orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,palevioletred:db7093,' +
  'papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,' +
  'purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1,' +
  'saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,' +
  'sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,' +
  'snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,' +
  'tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5,' +
  'yellow:ffff00,yellowgreen:9acd32';

/** Plain JS runtime injected into Excalidraw's prod chunk (zero eval in the renderer). */
export const DARK_COLOR_RUNTIME = `
var __neuronDarkColorCache,__neuronNamedColors,__neuronDarkImages,__neuronDarkImageCanvases;
function __neuronClampByte(v){return v<=0?0:v>=255?255:Math.round(v)}
function __neuronDarkRgb(r,g,b){
  var r1=237.15-.86*r,g1=237.15-.86*g,b1=237.15-.86*b;
  return[
    __neuronClampByte(-.574*r1+1.43*g1+.144*b1),
    __neuronClampByte(.426*r1+.43*g1+.144*b1),
    __neuronClampByte(.426*r1+1.43*g1-.856*b1)
  ];
}
function __neuronParseAlpha(s){
  var v=s.endsWith("%")?parseFloat(s)/100:parseFloat(s);
  return Number.isNaN(v)?null:v<0?0:v>1?1:v;
}
function __neuronParseChannel(s){
  var v=s.endsWith("%")?parseFloat(s)*2.55:parseFloat(s);
  return Number.isNaN(v)?null:v<0?0:v>255?255:v;
}
function __neuronHueToRgb(p,q,t){
  if(t<0)t+=1;if(t>1)t-=1;
  if(t<1/6)return p+(q-p)*6*t;
  if(t<1/2)return q;
  if(t<2/3)return p+(q-p)*(2/3-t)*6;
  return p;
}
function __neuronParseColor(raw){
  var s=raw.trim().toLowerCase();
  if(!s||s==="transparent"||s==="none")return null;
  if(s[0]==="#"){
    var h=s.slice(1),n=h.length;
    if(!/^[0-9a-f]+$/.test(h))return null;
    if(n===3||n===4){
      var r=parseInt(h[0]+h[0],16),g=parseInt(h[1]+h[1],16),b=parseInt(h[2]+h[2],16);
      return[r,g,b,n===4?parseInt(h[3]+h[3],16)/255:null];
    }
    if(n===6||n===8){
      var r6=parseInt(h.slice(0,2),16),g6=parseInt(h.slice(2,4),16),b6=parseInt(h.slice(4,6),16);
      return[r6,g6,b6,n===8?parseInt(h.slice(6,8),16)/255:null];
    }
    return null;
  }
  var m=s.match(/^(rgba?|hsla?)\\(([^)]+)\\)$/);
  if(m){
    var fn=m[1],body=m[2].trim();
    var slash=body.split("/");
    var parts=slash[0].trim().split(/[\\s,]+/).filter(Boolean);
    var alphaPart=slash.length===2?slash[1].trim():parts.length===4?parts[3]:null;
    if(parts.length<3||(slash.length===2&&parts.length!==3)||(slash.length===1&&parts.length>4))return null;
    var a=alphaPart!==null?__neuronParseAlpha(alphaPart):null;
    if(alphaPart!==null&&a===null)return null;
    if(fn[0]==="r"){
      var rc=__neuronParseChannel(parts[0]),gc=__neuronParseChannel(parts[1]),bc=__neuronParseChannel(parts[2]);
      if(rc===null||gc===null||bc===null)return null;
      return[rc,gc,bc,a];
    }
    var hs=parts[0],hue=parseFloat(hs);
    if(Number.isNaN(hue))return null;
    if(hs.endsWith("grad"))hue=hue*.9;
    else if(hs.endsWith("rad"))hue=hue*180/Math.PI;
    else if(hs.endsWith("turn"))hue=hue*360;
    var sat=parseFloat(parts[1])/100,lit=parseFloat(parts[2])/100;
    if(Number.isNaN(sat)||Number.isNaN(lit))return null;
    hue=((hue%360)+360)%360/360;
    sat=sat<0?0:sat>1?1:sat;lit=lit<0?0:lit>1?1:lit;
    var rH,gH,bH;
    if(sat===0){rH=gH=bH=lit}else{
      var q=lit<.5?lit*(1+sat):lit+sat-lit*sat,p=2*lit-q;
      rH=__neuronHueToRgb(p,q,hue+1/3);gH=__neuronHueToRgb(p,q,hue);bH=__neuronHueToRgb(p,q,hue-1/3);
    }
    return[rH*255,gH*255,bH*255,a];
  }
  if(!__neuronNamedColors){
    __neuronNamedColors=new Map;
    for(var pair of ${JSON.stringify(NAMED_COLORS)}.split(",")){
      var kv=pair.split(":");
      __neuronNamedColors.set(kv[0],kv[1]);
    }
  }
  var hex=__neuronNamedColors.get(s);
  if(hex)return[parseInt(hex.slice(0,2),16),parseInt(hex.slice(2,4),16),parseInt(hex.slice(4,6),16),null];
  return null;
}
function __neuronDarkColor(color){
  if(typeof color!=="string")return color;
  __neuronDarkColorCache??=new Map;
  var cached=__neuronDarkColorCache.get(color);
  if(cached!==void 0)return cached;
  var parsed=__neuronParseColor(color);
  var out=color;
  if(parsed){
    var rgb=__neuronDarkRgb(parsed[0],parsed[1],parsed[2]);
    out=parsed[3]===null?"rgb("+rgb[0]+", "+rgb[1]+", "+rgb[2]+")":"rgba("+rgb[0]+", "+rgb[1]+", "+rgb[2]+", "+parsed[3]+")";
  }else if(color.trim().toLowerCase()==="transparent"){
    out="transparent";
  }
  if(__neuronDarkColorCache.size>=2048)__neuronDarkColorCache.clear();
  __neuronDarkColorCache.set(color,out);
  return out;
}
function __neuronFindDescriptor(obj,key){
  for(var p=Object.getPrototypeOf(obj);p;p=Object.getPrototypeOf(p)){
    var d=Object.getOwnPropertyDescriptor(p,key);
    if(d)return d;
  }
  return null;
}
function __neuronSetDarkCanvas(ctx,dark){
  if(typeof document!=="undefined"&&document.documentElement&&document.documentElement.dataset&&!document.documentElement.dataset.neuronDarkCanvas)document.documentElement.dataset.neuronDarkCanvas="1";
  if(!ctx)return ctx;
  ctx.__neuronDark=!!dark;
  if(ctx.__neuronDarkPatched)return ctx;
  ctx.__neuronDarkPatched=!0;
  for(var key of["fillStyle","strokeStyle"]){
    (function(k){
      var desc=__neuronFindDescriptor(ctx,k);
      if(!desc||!desc.set||!desc.get)return;
      var get=desc.get,set=desc.set;
      Object.defineProperty(ctx,k,{
        configurable:!0,
        get:function(){return get.call(this)},
        set:function(v){set.call(this,this.__neuronDark&&typeof v==="string"?__neuronDarkColor(v):v)}
      });
    })(key);
  }
  return ctx;
}
function __neuronClearDarkImages(){
  if(__neuronDarkImageCanvases){
    for(var r of __neuronDarkImageCanvases){
      var c=r.deref();
      if(c){c.width=0;c.height=0}
    }
    __neuronDarkImageCanvases.clear();
  }
  __neuronDarkImages=new WeakMap;
}
function __neuronDarkImage(img,targetW,targetH){
  if(!img||!img.naturalWidth||!img.naturalHeight)return img;
  var nw=img.naturalWidth,nh=img.naturalHeight;
  var maxDim=2048,cap=Math.min(maxDim/nw,maxDim/nh);
  var scale=1;
  if(targetW>0&&targetH>0&&cap>1){
    var wanted=Math.max(1,targetW/nw,targetH/nh);
    var bucket=wanted<=1?1:Math.pow(2,Math.ceil(Math.log2(wanted)));
    scale=Math.max(1,Math.min(bucket,cap));
  }
  var cw=Math.max(1,Math.round(nw*scale)),ch=Math.max(1,Math.round(nh*scale));
  __neuronDarkImages??=new WeakMap;
  var cached=__neuronDarkImages.get(img);
  if(cached&&cached.canvas.width>=cw&&cached.canvas.height>=ch)return cached.canvas;
  try{
    if(cached){cached.canvas.width=0;cached.canvas.height=0}
    var c=document.createElement("canvas");
    c.width=cw;c.height=ch;
    var g=c.getContext("2d");
    if(!g)return img;
    g.drawImage(img,0,0,cw,ch);
    var id=g.getImageData(0,0,cw,ch),d=id.data;
    for(var i=0;i<d.length;i+=4){
      if(d[i+3]===0)continue;
      var rgb=__neuronDarkRgb(d[i],d[i+1],d[i+2]);
      d[i]=rgb[0];d[i+1]=rgb[1];d[i+2]=rgb[2];
    }
    g.putImageData(id,0,0);
    __neuronDarkImageCanvases??=new Set;
    __neuronDarkImageCanvases.add(new WeakRef(c));
    __neuronDarkImages.set(img,{canvas:c});
    return c;
  }catch{
    return img;
  }
}
`;

const runtime = new Function(
  `${DARK_COLOR_RUNTIME}\nreturn { darkModeRgb: __neuronDarkRgb, darkModeColor: __neuronDarkColor, setDarkCanvas: __neuronSetDarkCanvas, darkModeImage: __neuronDarkImage, clearDarkImages: __neuronClearDarkImages };`,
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

export const darkModeRgb = runtime.darkModeRgb;
export const darkModeColor = runtime.darkModeColor;
export const setDarkCanvas = runtime.setDarkCanvas;
export const darkModeImage = runtime.darkModeImage;
export const clearDarkImages = runtime.clearDarkImages;
