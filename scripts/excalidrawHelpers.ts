/**
 * Pure-JS runtime helpers shared between Excalidraw's build-time bundle patches and unit tests:
 *
 * 1. `INTERACTIVE_CANVAS_RUNTIME`: determines whether Excalidraw's `interactive` overlay canvas has
 *    anything to draw so its GPU backing buffer can stay `0×0` while idle (#131).
 * 2. `XIAOLAI_FONT_RUNTIME`: detects whether scene or edited text needs Excalidraw's 209-subset
 *    `Xiaolai` CJK fallback font so Latin Drawings skip registering 209 `FontFace`s (#131, #132).
 */

export const INTERACTIVE_CANVAS_RUNTIME = `
function __neuronHasTrueKey(obj){
  if(!obj)return!1;
  for(var k in obj)if(obj[k])return!0;
  return!1;
}
function __neuronNeedsInteractive(selected,appState,renderConfig){
  if(selected&&selected.length>0)return!0;
  if(appState.selectionElement&&!appState.isCropping)return!0;
  if(appState.editingLinearElement)return!0;
  if(appState.selectedLinearElement)return!0;
  if(appState.editingTextElement)return!0;
  if(appState.isBindingEnabled&&appState.suggestedBindings&&appState.suggestedBindings.some(function(b){return b!=null}))return!0;
  if(appState.frameToHighlight)return!0;
  if(appState.elementsToHighlight&&appState.elementsToHighlight.length>0)return!0;
  if(appState.editingGroupId)return!0;
  if(__neuronHasTrueKey(appState.selectedGroupIds))return!0;
  if(appState.croppingElementId)return!0;
  if(appState.searchMatches&&appState.searchMatches.length>0)return!0;
  if(appState.snapLines&&appState.snapLines.length>0)return!0;
  if(renderConfig){
    if(renderConfig.remoteSelectedElementIds&&renderConfig.remoteSelectedElementIds.size>0)return!0;
    if(renderConfig.remotePointerViewportCoords&&renderConfig.remotePointerViewportCoords.size>0)return!0;
    if(renderConfig.renderScrollbars)return!0;
  }
  return!1;
}
`;

export const XIAOLAI_FONT_RUNTIME = `
var __neuronXiaolaiRe;
function __neuronGetXiaolaiRe(){
  return __neuronXiaolaiRe||(__neuronXiaolaiRe=/[\\u1100-\\u11FF\\u20A0-\\u20BD\\u20DD-\\u20DE\\u25EF\\u2E80-\\u9FFF\\uAC00-\\uD7AF\\uF900-\\uFAFF\\uFE30-\\uFE4F\\uFF00-\\uFFEF\\u{20000}-\\u{2FA1F}]/u);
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
`;

const interactiveRuntime = new Function(
  `${INTERACTIVE_CANVAS_RUNTIME}\nreturn { needsInteractiveCanvas: __neuronNeedsInteractive };`,
)() as {
  needsInteractiveCanvas: (
    selectedElements: unknown[],
    appState: Record<string, unknown>,
    renderConfig: Record<string, unknown>,
  ) => boolean;
};

const fontRuntime = new Function(
  `${XIAOLAI_FONT_RUNTIME}\nreturn { textNeedsXiaolai: __neuronTextNeedsXiaolai, hasXiaolaiChars: __neuronHasXiaolaiChars };`,
)() as {
  textNeedsXiaolai: (text: string) => boolean;
  hasXiaolaiChars: (charsPerFamily: Record<number, Iterable<string>>) => boolean;
};

export const needsInteractiveCanvas = interactiveRuntime.needsInteractiveCanvas;
export const textNeedsXiaolai = fontRuntime.textNeedsXiaolai;
export const hasXiaolaiChars = fontRuntime.hasXiaolaiChars;
