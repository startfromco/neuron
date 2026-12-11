# Links to Drawings carry the extension

A Link to a Drawing is written `[[Plan.excalidraw]]`, while `[[Plan]]` only ever means a Note, decided in [Links to Drawings](https://github.com/startfromco/neuron/issues/81). Letting `[[Plan]]` find either kind, with the Note winning a clash, would make what a Link opens depend on what else exists in the Notebook: adding a Note called Plan would silently retarget every Link that used to open the Drawing. With the extension, a Note and a Drawing can share a Title, existing Links never change meaning, and the form matches Embeds, which already name files with their extension. The Link still shows as "Plan".

## Consequences

The Links are written into the user's Notes, so changing this later means rewriting them. `[[` completion inserts the extension when a Drawing is picked, so nobody types it by hand.
