# A trashed Drawing's date lives inside its file

Trashing a Drawing writes a `trashed` date into the Drawing's own Excalidraw JSON as one extra top-level entry, and restoring removes it, decided in [Trash and Archive without Frontmatter](https://github.com/startfromco/neuron/issues/82). A Note keeps this date in its Frontmatter so the retention clock travels with the file through sync; a Drawing has no Frontmatter, so the date goes in the one place that travels with it too. It is safe because a trashed Drawing opens read-only, so Excalidraw never rewrites the file and drops the unknown entry.

## Considered Options

- **The file's modified time**: loses the true trash date and relies on sync keeping file times.
- **A list file in the trash folder**: one shared file that two Macs can change at once, and that falls out of step with the files it describes.

## Consequences

Neuron writes into a third-party format. Whether other Excalidraw tools ignore the entry is unverified; it matters only for a file opened elsewhere while it sits in the Trash.
