/**
 * Pure-JS runtime helper injected into Excalidraw's production index bundle at build time (#131).
 *
 * Determines whether Excalidraw's `interactive` overlay canvas has anything to draw so its GPU
 * backing buffer can stay `0×0` while idle (keeping CSS `width`/`height` for pointer hit-testing).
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
