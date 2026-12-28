/**
 * Pure-JS runtime helpers injected into Excalidraw's production canvas chunk at build time (#131, #132).
 *
 * Defers registering and loading Excalidraw's 209-subset `Xiaolai` CJK fallback font (12.08 MB on
 * disk) until a Drawing or interactively typed text in a font family that falls back to Xiaolai
 * (`Excalifont` or `Xiaolai` itself per Excalidraw's `bo(e)`) actually contains CJK characters.
 */
export const XIAOLAI_FONT_RUNTIME = `
var __neuronXiaolaiRe,__neuronFontsInstances,__neuronXiaolaiChars;
function __neuronGetXiaolaiRe(){
  return __neuronXiaolaiRe||(__neuronXiaolaiRe=/[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}｀＇＾〃〰〆＃＆＊＋－ー／＼＝｜￤〒￢￣（［｛〈《｟｢「『【〖〔〘〚＜〝）］｝〉》｠｣」』】〗〕〙〛＞。．，、〟‥？！：；・〜〞￥￦￡￠＄]/u);
}
function __neuronTextNeedsXiaolai(text){
  return typeof text==="string"&&text.length>0&&__neuronGetXiaolaiRe().test(text);
}
function __neuronHasXiaolaiChars(charsPerFamily){
  if(!charsPerFamily)return!1;
  var re=__neuronGetXiaolaiRe();
  for(var k in charsPerFamily){
    var set=charsPerFamily[k];
    if(!set)continue;
    for(var ch of set)if(re.test(ch))return!0;
  }
  return!1;
}
function __neuronEnsureXiaolai(){
  if(!ne.registered.has(Un[Mn])){
    ne.register(Mn,Fr[Un[Mn]]??Fr[Ie.Excalifont],...b1);
  }
}
function __neuronTrackFonts(inst){
  __neuronFontsInstances??=new Set;
  __neuronFontsInstances.add(new WeakRef(inst));
}
function __neuronNotifyFontsLoaded(loaded){
  if(!loaded||!loaded.length||!__neuronFontsInstances)return;
  for(var r of __neuronFontsInstances){
    var inst=r.deref();
    if(inst)inst.onLoaded(loaded);
    else __neuronFontsInstances.delete(r);
  }
}
function __neuronMaybeLoadXiaolai(e){
  if(e.fontFamily!==Ie.Excalifont&&e.fontFamily!==Un[Mn]&&e.fontFamily!==Mn)return;
  if(!__neuronTextNeedsXiaolai(e.text))return;
  var needReg=!Nn.registered.has(Un[Mn]);
  if(needReg)__neuronEnsureXiaolai();
  __neuronXiaolaiChars??=new Set;
  var re=__neuronGetXiaolaiRe(),missing=new Set;
  for(var ch of e.text){
    if(!re.test(ch))continue;
    var key=e.fontFamily+":"+ch;
    if(!__neuronXiaolaiChars.has(key))missing.add(ch);
  }
  if(!needReg&&!missing.size)return;
  for(var m of missing)__neuronXiaolaiChars.add(e.fontFamily+":"+m);
  var chars=Array.from(missing).join("");
  if(
    !needReg&&
    typeof window!=="undefined"&&
    window.document&&
    window.document.fonts&&
    typeof window.document.fonts.check==="function"&&
    typeof Ee==="function"&&
    window.document.fonts.check(Ee({fontFamily:e.fontFamily,fontSize:16}),chars)
  )return;
  Nn.loadFontFaces([e.fontFamily],{[e.fontFamily]:missing.size?missing:new Set(e.text)})
    .then(__neuronNotifyFontsLoaded,function(){});
}
`;
