# A Todo is its own JSON file, not a markdown checklist

A Todo is a `.todo` file holding JSON that only Neuron reads, decided in [Todos](https://github.com/startfromco/neuron/issues/229). A Task carries an id, Details, a Due date, a Repeat and the time it was completed, and Tasks are reordered, completed and reopened many times a day. Kept as `- [ ]` lines in a Note, each of those would have to be written into and parsed back out of free text that a person or an outside agent can also retype, and one stray edit would lose a date or a Repeat without a word. A fixed shape with a `version`, checked strictly on open, either reads whole or opens read-only.

## Considered Options

- **Checklist lines in a Note**, with dates in a trailing marker as other markdown apps do: readable anywhere, but no stable identity for a Task, and the markers are a private syntax inside a file that promises to be plain markdown.
- **One markdown file per Task**, with Properties in Frontmatter: plain files, but a list of fifty Tasks is fifty files, and their order needs a file of its own.

## Consequences

This is the one kind of file in a Notebook that nothing else opens: it breaks "a Notebook is a plain folder of markdown files" more than a Drawing does, since other Excalidraw tools open a Drawing. An outside agent can still read and write a Todo, as the JSON is small and its shape is written down in the spec (section 27), but a file it gets wrong opens read-only until it is put right. The shape can only change by raising `version` and reading every older one for good.
