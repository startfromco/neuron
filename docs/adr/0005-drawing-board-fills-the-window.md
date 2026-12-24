# The Drawing board fills the window, outside the Panes

The Drawing board fills the whole window below the Launchbar instead of showing in a Pane, decided in [An open Drawing in the window](https://github.com/startfromco/neuron/issues/80) to give drawing the most space. It is the one View that breaks the "one centred column" principle (spec section 1): a Drawing never shows beside a Note or another Drawing, and opening one ends a Split, as Search and Bookmarks do. Fitting it into the existing Panes and Split, the plan while charting, was turned down because a centred column or half a window is too little room to draw in.

## Consequences

Open drawings are still ordinary Tabs, so the Tab list (in the Left sidebar) is how to move between Drawings and Notes. Only the Drawing on screen is held in memory; zoom, scroll and undo do not survive leaving it.
