# Bookmarks read only `bookmark: true`

Renaming Favourites to Bookmarks also renames the Property that stores one: Neuron writes and reads `bookmark: true`, and no longer reads `favourite: true`, decided in [Rename Favourites to Bookmarks](https://github.com/startfromco/neuron/issues/144). Existing Notes are not migrated. A Note with only the old line is not a Bookmark, and the line is kept as written like any unknown Property. The README's "Upgrading" section and the Release tell users to change the line by hand; a find and replace across the Notebook folder does it.

## Considered Options

- **Read both lines, write only `bookmark`**: no Note loses its mark, but the old word stays in the code for good, and a Note with both lines can disagree with itself (`favourite: true` with no `bookmark`, after the Bookmark is removed).
- **Rewrite every Note on first launch**: touches files the user did not change, on every Mac that opens the Notebook, through whatever sync they use.

## Consequences

After the update, the Bookmarks View is empty until the user edits their Notes. Someone who skips the release notes sees their Favourites gone, with nothing in the app to explain why. The app is pre-1.0, which is why this cost was taken.
