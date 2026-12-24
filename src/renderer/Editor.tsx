import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { Annotation, Compartment, EditorState, Transaction, type Text } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { X } from 'lucide-react';
import type { RegisterableHotkeyChord } from '@tanstack/react-hotkeys';
import {
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { addTag, frontmatterEnd, isBookmarked, removeTag, tags } from '../shared/frontmatter';
import { attachments, pastedImages } from './attachments';
import {
  codeBlockPointer,
  leftCopyIcon,
  movedOnCopyIcon,
  onPointedCode,
  type PointedCode,
} from './codeBlock';
import { editingKeys } from './editingKeys';
import { pasteAddress } from './formatting';
import { iconOf, type OpenNote } from './commands';
import { Tip } from './Tip';
import { HOVER, Toolbar } from './Toolbar';
import type { autosave } from './autosave';
import { TAG, tagSuggestions } from '../shared/search-query';
import { typeName } from './explorer';
import {
  followLink,
  headingLine,
  openAttachment,
  openWebAddress,
  linkContext,
  links,
  relink,
  type Followed,
  type Links,
} from './links';
import {
  bodyStart,
  embedsIn,
  livePreview,
  noteTextStyle,
  readMode,
  setEmbeds,
  toggleReadMode,
} from './livePreview';
import { titleOf } from '../shared/notebook';
import { findIn, goSearch, searchInNote, setSearch, stepSearch } from './searchInNote';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Command, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';

/**
 * A web address pasted over selected text makes it a link. Editing: Paste comes this way too; Editing:
 * Paste as plain text does not. A paste that carries an image is left to become an Attachment.
 */
const linkOnPaste = EditorView.domEventHandlers({
  paste(e, view) {
    if (view.state.readOnly || pastedImages(e).length) return false;
    const linked = pasteAddress(view.state, e.clipboardData?.getData('text/plain') ?? '');
    if (!linked) return false;
    e.preventDefault();
    view.dispatch(linked, { userEvent: 'input.paste', scrollIntoView: true });
    return true;
  },
});

const extensions = [
  livePreview,
  searchInNote,
  links,
  codeBlockPointer,
  history(),
  // Esc belongs to the window: it puts the Note away rather than collapsing the selection.
  // Command+I is Format: Italic, not selecting the parent syntax.
  editingKeys,
  linkOnPaste,
  keymap.of([
    ...defaultKeymap.filter((binding) => binding.key !== 'Escape' && binding.key !== 'Mod-i'),
    ...historyKeymap,
  ]),
  noteTextStyle,
];

// Each shown state gets the listener and Link following for the path it shows under, so a new Note keeps its state once written.
const listen = new Compartment();
const create = (doc: string) =>
  EditorState.create({
    doc,
    selection: { anchor: Math.max(frontmatterEnd(doc), 0) },
    // Where Links resolve from is set as the state shows, so a written new Note follows its new path.
    extensions: [extensions, linkContext, listen.of([])],
  });

/**
 * Draws a small Note off screen and drops it, so the session's first open does not pay for the
 * Editor's first draw: its styles, the Markdown parser and the browser's first layout of a Note.
 */
export function warm() {
  const parent = document.createElement('div');
  parent.inert = true;
  parent.style.cssText =
    'position:absolute;visibility:hidden;width:40rem;height:20rem;overflow:hidden';
  parent.className = 'font-note';
  document.body.append(parent);
  const view = new EditorView({
    parent,
    state: create(
      '---\ntags: [warm]\n---\n# Warm\n\nA [[Link]], **bold**, `code` and a #tag.\n\n- [ ] one\n',
    ),
  });
  view.requestMeasure({
    read: () => {},
    write: () => {
      view.destroy();
      parent.remove();
    },
  });
}

/** The view showing each Note: the same Note in both Panes is two views of one Tab, kept in step. */
const shownIn = new Map<EditorView, string>();
const mirrored = Annotation.define<boolean>();

/** Copies `view`'s typing into the other view of its Note, outside that view's undo. */
function mirror(trs: readonly Transaction[], view: EditorView) {
  const path = shownIn.get(view);
  for (const [other, p] of shownIn)
    if (other !== view && p === path)
      for (const tr of trs)
        if (tr.docChanged && !tr.annotation(mirrored))
          other.dispatch({
            changes: tr.changes,
            annotations: [mirrored.of(true), Transaction.addToHistory.of(false)],
            filter: false,
          });
}

type Props = {
  path: string;
  /** Its Pane has focus, so the Editor may take it. */
  focused: boolean;
  /** Each Open note's editor state, kept while its Tab is open, so switching back keeps text, cursor and undo. */
  states: Map<string, EditorState>;
  onUnreadable: (path: string) => void;
  /** An archived Note: it shows in Read mode only. */
  readOnly?: boolean;
  saver: ReturnType<typeof autosave>;
  /** The Note that shows and its view, for changes from outside; null while none shows. */
  liveRef: RefObject<({ path: string } & OpenNote) | null>;
  /** Every change to the text. */
  onEdit: (path: string, doc: Text) => void;
  /** A new Note not yet written: it starts empty, with its Title ready to type. */
  unwritten: boolean;
  /** A Title typed, on Enter or leaving the Title (and Esc for a new Note): it writes a new Note and renames a written one. */
  onTitle: (path: string, title: string) => void;
  /** Opens Search in Note filled with `query` when `path` is shown; a new object each time (Search uses this). */
  find?: { path: string; query: string };
  /** What Links and Embeds resolve against, and where image addresses start: the same object until the Notebook changes. */
  links: Links;
  /** Reads the Notebook's files again, after a paste or drop saved one. */
  onAttached: () => Promise<unknown>;
  /** Where the last followed Link lands. */
  jump: Jump | null;
  onFollow: (link: Followed, from: string) => void;
  /** Runs the Command `name`, for the Toolbar; a code block's copy icon hands over that block's `code`. */
  onCommand: (name: string, code?: string) => void;
  /** The Shortcut of the Command `name` when it has one that works, for the Toolbar's tooltips. */
  shortcutOf: (name: string) => RegisterableHotkeyChord | undefined;
};

/** A followed Link's Note, opened at its heading, or at the top. */
export type Jump = { path: string; heading: string | null };

/** What React shows for `state`: the tag row, and Search in Note's field (null when closed). */
type Row = {
  tags: string[];
  bookmarked: boolean;
  read: boolean;
  search: { query: string; count: string } | null;
};

function rowOf(state: EditorState): Row {
  const found = findIn(state);
  const head = state.sliceDoc(0, state.field(bodyStart));
  return {
    tags: tags(head),
    bookmarked: isBookmarked(head),
    read: state.field(readMode),
    search: found && {
      query: found.query,
      count: !found.query
        ? ''
        : found.matches.length
          ? `${found.current + 1} of ${found.matches.length}`
          : 'No matches',
    },
  };
}
const sameRow = (a: Row, b: Row) =>
  a.read === b.read &&
  a.bookmarked === b.bookmarked &&
  a.tags.join('\n') === b.tags.join('\n') &&
  a.search?.query === b.search?.query &&
  a.search?.count === b.search?.count;

/** Opens Search in Note (keeping its query if already open, unless given one) and focuses its field. */
function openSearch(v: EditorView, field: RefObject<HTMLInputElement | null>, query?: string) {
  goSearch(v, setSearch.of(query ?? findIn(v.state)?.query ?? ''));
  requestAnimationFrame(() => field.current?.select());
}

/** The Editor View: the Title on its own line, the tag row, then the Note in CodeMirror. */
export function Editor({
  path,
  focused,
  states,
  onUnreadable,
  readOnly = false,
  saver,
  liveRef,
  onEdit,
  unwritten,
  onTitle,
  find,
  links,
  onAttached,
  jump,
  onFollow,
  onCommand,
  shortcutOf,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const latest = useRef({ links, onAttached, jump, onFollow, focused });
  const landed = useRef<Jump | null>(null);
  useEffect(() => {
    latest.current = { links, onAttached, jump, onFollow, focused };
  });

  /** Moves to the followed Link's heading, or the top of the body, once per follow. */
  const land = useCallback((v: EditorView, path: string) => {
    const j = latest.current.jump;
    if (!j || j === landed.current || j.path !== path) return;
    landed.current = j;
    const line = j.heading === null ? null : headingLine(v.state, j.heading);
    const at = line === null ? v.state.field(bodyStart) : v.state.doc.line(line).from;
    v.dispatch({
      selection: { anchor: at },
      effects: EditorView.scrollIntoView(at, { y: 'start' }),
    });
  }, []);
  const field = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState<string | null>(null);
  const found = useRef<Props['find']>(undefined);
  const [row, setRow] = useState<Row>({
    tags: [],
    bookmarked: false,
    read: false,
    search: null,
  });
  const [adding, setAdding] = useState(false);
  const addTagButton = useRef<HTMLButtonElement>(null);
  /** The code block under the pointer, which gets the copy icon. */
  const [pointed, setPointed] = useState<PointedCode | null>(null);
  // The "+ tag" field: what is typed, the Notebook's Tags as fetched when it opened, the highlighted one.
  const [typed, setTyped] = useState('');
  const [known, setKnown] = useState<string[]>([]);
  const [picked, setPicked] = useState(-1);
  const offered = adding ? tagSuggestions(typed, row.tags, known) : [];
  const tagField = useRef<HTMLInputElement>(null);
  const pickedRow = useRef<HTMLDivElement>(null);
  const [tagList, setTagList] = useState('');
  const tagListEl = useCallback((el: HTMLDivElement | null) => setTagList(el?.id ?? ''), []);
  useLayoutEffect(() => {
    tagField.current?.setAttribute('aria-activedescendant', pickedRow.current?.id ?? '');
    pickedRow.current?.scrollIntoView({ block: 'nearest' });
  });
  const openTags = () => {
    setTyped('');
    setPicked(-1);
    setAdding(true);
    void window.neuron.tags().then(setKnown);
  };
  /** Adds `t` when it is a valid Tag, then closes the field and returns to the Note's text. */
  const addTyped = (t: string) => {
    if (TAG.exec(t)?.[0] === t) editTags((head) => addTag(head, t));
    setAdding(false);
    view.current!.focus();
  };
  const sync = (state: EditorState) =>
    setRow((was) => {
      const next = rowOf(state);
      return sameRow(was, next) ? was : next;
    });

  /** Rewrites only the Frontmatter, as one undoable change past the filter that guards it. */
  const editTags = (edit: (head: string) => string) => {
    const v = view.current!;
    const end = v.state.field(bodyStart);
    const changes = v.state.changes({ from: 0, to: end, insert: edit(v.state.sliceDoc(0, end)) });
    // A cursor at the very start stays in the body, not in front of a Frontmatter that was just made.
    v.dispatch({ changes, selection: v.state.selection.map(changes, 1), filter: false });
  };

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      dispatchTransactions(trs, view) {
        view.update(trs);
        sync(view.state);
        mirror(trs, view);
      },
    });
    view.current = v;
    return () => v.destroy();
  }, []);

  useEffect(() => {
    const v = view.current!;
    const el = host.current!;
    let current = true;
    // A Note whose text Neuron does not have yet (new from another Mac, its download still on its way)
    // is the one open that waits: the Note shown before leaves the page rather than sit under this Title.
    let late: ReturnType<typeof setTimeout> | undefined;
    const arrived = () => {
      clearTimeout(late);
      el.style.visibility = '';
    };
    const reading = new Set<string>();
    /** Reads embedded Notes in: an open one's latest text, else the file as saved. */
    const readEmbeds = (paths: string[]) => {
      for (const p of paths) {
        if (reading.has(p)) continue;
        reading.add(p);
        Promise.resolve(states.get(p)?.doc.toString() ?? window.neuron.readNote(p)).then(
          (text) => {
            reading.delete(p);
            if (current) v.dispatch({ effects: setEmbeds.of(new Map([[p, text]])) });
          },
          () => {}, // unreadable: it shows empty, and is not asked for again until shown again
        );
      }
    };
    const show = (state: EditorState) => {
      const { links } = latest.current;
      const effect = relink(state, path, links);
      if (effect) state = state.update({ effects: effect }).state;
      v.setState(state);
      shownIn.set(v, path);
      liveRef.current = { path, view: v, find: () => openSearch(v, field), readOnly };
      v.dispatch({
        effects: listen.reconfigure([
          followLink.of((link) => latest.current.onFollow(link, path)),
          openAttachment.of((file) => void window.neuron.openAttachment(file)),
          openWebAddress.of((url) => void window.neuron.openWebAddress(url)),
          onPointedCode.of(setPointed),
          attachments(path, () => latest.current.onAttached()),
          EditorView.updateListener.of((u) => {
            readEmbeds(embedsIn(u.state, true));
            if (!u.docChanged) return;
            states.set(path, u.state); // kept current, so a new Note is written with its latest text
            onEdit(path, u.state.doc);
          }),
        ]),
      });
      readEmbeds(embedsIn(v.state)); // afresh each time it shows: embedded Notes may have been saved since
      sync(state);
      setAdding(false);
      setPointed(null);
      land(v, path);
      if (latest.current.focused) {
        if (unwritten && title.current) title.current.select();
        else v.focus();
      }
      arrived();
      el.dataset.note = path; // the budget harness waits for this
      setShown(path);
    };
    const kept = states.get(path);
    if (kept) show(kept);
    else if (unwritten) {
      const state = create('');
      states.set(path, state);
      show(state);
    } else {
      late = setTimeout(() => (el.style.visibility = 'hidden'), 100);
      window.neuron.readNote(path).then(
        (doc) => {
          if (!current) return;
          const fresh = create(doc);
          const state = readOnly ? fresh.update({ effects: toggleReadMode.of(null) }).state : fresh;
          saver.opened(path, state.doc);
          states.set(path, state);
          show(state);
        },
        () => current && onUnreadable(path),
      );
    }
    return () => {
      current = false;
      arrived();
      shownIn.delete(v);
      setShown(null);
      // A new Note's state is kept on every edit, and once written App puts its Frontmatter in it.
      if (el.dataset.note === path && !unwritten) states.set(path, v.state);
      if (liveRef.current?.path === path) liveRef.current = null;
      delete el.dataset.note;
      void saver.save(); // switching Tab, Esc, closing the Tab
    };
  }, [path, unwritten, readOnly, states, onUnreadable, saver, liveRef, onEdit, land]);

  // Switch Pane or a click brings focus back to the Note; on its Title already, a new Note's as it opens, it stays.
  useEffect(() => {
    if (focused && host.current!.dataset.note && document.activeElement !== title.current)
      view.current!.focus();
  }, [focused]);

  // The Notebook changed: Links and Embeds in the showing Note resolve afresh.
  useEffect(() => {
    const v = view.current!;
    const effect = host.current!.dataset.note === path && relink(v.state, path, links);
    if (effect) v.dispatch({ effects: effect });
  }, [links, path]);

  // A Link to a heading in the Note that already shows.
  useEffect(() => {
    if (jump && host.current!.dataset.note === jump.path) land(view.current!, jump.path);
  }, [jump, land]);

  // Opens Search in Note for `find` once, as soon as its Note is shown, at the first match.
  useEffect(() => {
    if (!find || find === found.current || shown !== find.path) return;
    found.current = find;
    const v = view.current!;
    v.dispatch({ selection: { anchor: v.state.field(bodyStart) } });
    openSearch(v, field, find.query);
  }, [find, shown]);

  const commitTitle = (input: HTMLTextAreaElement) => {
    const typed = input.value.trim();
    if (typed && typed !== titleOf(path)) onTitle(path, typed);
    else input.value = titleOf(path);
  };

  return (
    <>
      {/* On top of the Explorer, one centred column as wide as the Settings say. */}
      {/* No effect while the Pane is wider than the column; narrower, it keeps the text clear of the Toolbar. */}
      <div className="editor absolute inset-0 overflow-x-hidden overflow-y-auto bg-paper px-7">
        <div className="mx-auto max-w-(--editor-width) px-4 pt-6 pb-[40vh] font-note text-(length:--text-size) leading-[1.65]">
          {/* A textarea, so a long Title wraps instead of running out of sight. */}
          <textarea
            ref={title}
            key={path}
            rows={1}
            className="note-title mx-0 mt-0 mb-4 block w-full resize-none border-0 bg-transparent p-0 text-inherit [font-family:inherit] text-title font-bold outline-none [field-sizing:content]"
            aria-label="Title"
            aria-multiline="false"
            defaultValue={titleOf(path)}
            readOnly={readOnly}
            onChange={(e) => typeName(e.currentTarget)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !unwritten) {
                // Esc takes back what was typed in a written Note's Title, and the Note stays.
                e.preventDefault();
                e.currentTarget.value = titleOf(path);
                view.current!.focus();
                return;
              }
              if (e.key === 'Escape') commitTitle(e.currentTarget); // and Esc puts the Note away
              if (e.key !== 'Enter') return;
              e.preventDefault();
              commitTitle(e.currentTarget);
              view.current!.focus();
            }}
            onBlur={(e) => commitTitle(e.currentTarget)}
          />
          {/* A new Note gets its Frontmatter once written, so tags wait until then. */}
          {!unwritten && (
            // Plain muted `#tag` words, then a faint "+ tag".
            <div className="-mt-2.5 mb-6 flex flex-wrap items-baseline gap-2.5 text-small text-pencil">
              {row.tags.map((t) => (
                <span key={t} className="group">
                  #{t}
                  {!row.read && (
                    // Faded, not hidden: a hidden button takes no Tab. The overlay makes the 10px cross a 24px target.
                    <Button
                      type="button"
                      className="relative ml-0.5 text-graphite opacity-0 group-hover:opacity-100 focus-visible:opacity-100 after:absolute after:-inset-[7px]"
                      aria-label={`Remove tag ${t}`}
                      onClick={(e) => {
                        editTags((head) => removeTag(head, t));
                        // Pressed from the keyboard, focus goes on to "+ tag": this button is about to go.
                        if (e.detail === 0) addTagButton.current?.focus();
                      }}
                    >
                      <X size={10} strokeWidth={1.5} aria-hidden />
                    </Button>
                  )}
                </span>
              ))}
              {!row.read &&
                (adding ? (
                  // The Notebook's Tags that start with what is typed float under the field.
                  <Popover open={offered.length > 0}>
                    <PopoverAnchor asChild>
                      <Input
                        className="h-auto w-[12ch] rounded-none border-0 bg-transparent p-0"
                        aria-label="New tag"
                        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- it is an input
                        role="combobox"
                        aria-autocomplete="list"
                        aria-expanded={offered.length > 0}
                        aria-controls={tagList}
                        ref={(el) => {
                          tagField.current = el;
                          el?.focus();
                        }}
                        value={typed}
                        onChange={(e) => {
                          setTyped(e.currentTarget.value);
                          setPicked(-1);
                        }}
                        onBlur={() => setAdding(false)}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowDown')
                            setPicked((i) => Math.min(i + 1, offered.length - 1));
                          else if (e.key === 'ArrowUp') setPicked((i) => Math.max(i - 1, -1));
                          else if (e.key === 'Enter')
                            addTyped(offered[picked] ?? typed.trim().replace(/^#/, ''));
                          else if (e.key === 'Escape') {
                            setAdding(false);
                            view.current!.focus();
                          } else return;
                          e.preventDefault(); // Esc closes the field, not the Note
                        }}
                      />
                    </PopoverAnchor>
                    <PopoverContent
                      align="start"
                      className="w-48 overflow-hidden"
                      onOpenAutoFocus={(e) => e.preventDefault()} // typing stays in the field
                    >
                      <Command value={String(picked)} label="Tags" disablePointerSelection>
                        <CommandList ref={tagListEl} label="Tags" className="max-h-[200px] p-1">
                          {offered.map((t, i) => (
                            <CommandItem
                              key={i}
                              ref={i === picked ? pickedRow : undefined}
                              value={String(i)}
                              className="text-small"
                              onMouseMove={() => setPicked(i)}
                              onMouseDown={(e) => e.preventDefault()} // keeps the field from blurring
                              onSelect={() => addTyped(t)}
                            >
                              #{t}
                            </CommandItem>
                          ))}
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                ) : (
                  <Button
                    ref={addTagButton}
                    type="button"
                    className="text-graphite"
                    onClick={openTags}
                  >
                    + tag
                  </Button>
                ))}
            </div>
          )}
          <div className="relative">
            <div ref={host} />
            {pointed && (
              // Over the block's top right corner, outside the Note's own text: it takes no room and no click reaches the text.
              // As tall as the block, so the icon stays in reach at the top of a block scrolled part-way out.
              <div
                className="pointer-events-none absolute"
                style={{
                  top: pointed.top + 2,
                  right: pointed.right + 4,
                  height: pointed.height - 4,
                }}
              >
                {/* No Shortcut beside the name: a Shortcut copies the block the cursor is in, which need not be this one. */}
                <Tip label="Copy Code block" side="top">
                  <Button
                    type="button"
                    size="corner"
                    data-copy-code
                    // Search in Note floats over the same corner: while it is open the icon stops below it.
                    className={`${HOVER} pointer-events-auto sticky ${row.search ? 'top-12' : 'top-2'} bg-code-paper`}
                    aria-label="Copy Code block"
                    tabIndex={-1} // the Command serves the keyboard
                    onMouseDown={(e) => e.preventDefault()} // focus and the cursor stay where they are
                    onMouseMove={(e) => movedOnCopyIcon(view.current!, e)}
                    // The browser's own event: React names the nearest element it drew, which the Note's text is not.
                    onMouseLeave={(e) => leftCopyIcon(view.current!, e.nativeEvent.relatedTarget)}
                    onClick={() => onCommand('Copy Code block', pointed.code)}
                  >
                    {createElement(iconOf('Copy Code block'), {
                      size: 14,
                      strokeWidth: 1.3,
                      'aria-hidden': true,
                    })}
                  </Button>
                </Tip>
              </div>
            )}
          </div>
        </div>
      </div>
      {!unwritten && (
        <Toolbar
          read={row.read}
          bookmarked={row.bookmarked}
          readOnly={readOnly}
          onCommand={onCommand}
          shortcutOf={shortcutOf}
        />
      )}
      {row.search && (
        // A small field floating at the top right, just left of the Toolbar.
        <div
          style={{ right: 'calc(max(8px, (100% - var(--editor-width)) / 2 - 28px) + 36px)' }}
          className="absolute top-3 flex w-[280px] items-center gap-2.5 rounded-float border border-rule bg-sheet px-2.5 py-[5px] text-small shadow-float"
        >
          <Input
            className="h-auto w-auto flex-1 rounded-none border-0 bg-transparent p-0"
            ref={field}
            aria-label="Search in Note"
            placeholder="Search in Note"
            value={row.search.query}
            onChange={(e) => goSearch(view.current!, setSearch.of(e.currentTarget.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                goSearch(view.current!, stepSearch.of(e.shiftKey ? -1 : 1));
              } else if (e.key === 'Escape') {
                e.preventDefault(); // Esc closes Search in Note, not the Note
                view.current!.dispatch({ effects: setSearch.of(null) });
                view.current!.focus();
              }
            }}
          />
          <output className="text-pencil tabular-nums">{row.search.count}</output>
        </div>
      )}
    </>
  );
}
