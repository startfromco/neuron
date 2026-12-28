import { mkdirSync, rmSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  MATCH_END,
  MATCH_START,
  isTodo,
  leavesIn,
  titleOf,
  type Folder,
  type Note,
  type TodoItem,
  type SearchHit,
  type SearchResults,
} from '../shared/notebook';
import { frontmatterEnd, isBookmarked, tags } from '../shared/frontmatter';
import { matchQuery, tagFilters, tagsIn } from '../shared/search-query';
import { targetsIn } from '../shared/links';
import { readTodo, scheduledIn, searchTextOf, type Scheduled } from '../shared/todo';
import { contentHash } from './watch';

/** Bump when the schema changes: an index with another version is thrown away and rebuilt. */
const SCHEMA = 8;
/** Notes read and written per step of a sync, between which main gets the event loop back. */
const BATCH = 200;
const PAGE = 50;
/** Bodies longer than this get their excerpt from `excerptOf`: FTS5's snippet() scores every match against every other. */
const LONG = 32 * 1024;

const CREATE = `
  CREATE TABLE files (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, modified REAL NOT NULL, hash TEXT NOT NULL, bookmark INTEGER NOT NULL DEFAULT 0, links TEXT NOT NULL DEFAULT '[]', scheduled TEXT);
  CREATE VIRTUAL TABLE notes USING fts5(title, body, tags, tokenize = 'unicode61 remove_diacritics 2', prefix = '1 2 3');
  CREATE TABLE tags (tag TEXT NOT NULL, id INTEGER NOT NULL, PRIMARY KEY (tag, id)) WITHOUT ROWID;
  CREATE INDEX tags_id ON tags (id);
  PRAGMA user_version = ${SCHEMA};
`;

/** Opens the index, or throws away whatever is at `file` (broken, old schema) and starts empty. */
function open(file: string, retry = true): DatabaseSync {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (user_version === 0) db.exec(CREATE);
    else if (user_version !== SCHEMA) throw new Error(`index schema ${user_version}`);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL');
    return db;
  } catch (error) {
    db.close();
    if (!retry) throw error;
    for (const f of [file, `${file}-wal`, `${file}-shm`]) rmSync(f, { force: true });
    return open(file, false);
  }
}

/**
 * A Todo's excerpt (spec section 27): the matching Task alone. Its Tasks are indexed a line each,
 * so that is the first line of the excerpt with a match marked, or its first line when the Todo
 * was found by its Title.
 */
const taskExcerpt = (excerpt: string) => {
  const lines = excerpt.split('\n').filter((line) => line.trim());
  return lines.find((line) => line.includes(MATCH_START)) ?? lines[0] ?? '';
};

/**
 * About the excerpt snippet() gives, around where every phrase has first matched, matches marked.
 * shortcut: accents are not ignored here as they are in matching, so an accented match in a long Note
 * is left unmarked or the excerpt starts at the top; fine for the rare long Note, revisit if that shows.
 */
export function excerptOf(body: string, phrases: string[]): string {
  const word = '[\\p{L}\\p{N}]';
  const patterns = phrases.map((phrase) => {
    const prefix = phrase.endsWith('*');
    const text = phrase.slice(1, prefix ? -2 : -1).replaceAll('""', '"');
    const escaped = text
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\s+/g, '\\s+');
    return `(?<!${word})${escaped}${prefix ? `${word}*` : `(?!${word})`}`;
  });
  const firsts = patterns.map((pattern) => body.search(new RegExp(pattern, 'iu')));
  const at = Math.max(0, ...firsts);
  const from = at < 60 ? 0 : body.indexOf(' ', at - 60) + 1;
  const end = body.indexOf(' ', at + 100);
  const to = end === -1 ? body.length : end;
  const marked = body
    .slice(from, to)
    .replace(new RegExp(patterns.join('|'), 'giu'), (m) => MATCH_START + m + MATCH_END);
  return (from > 0 ? '…' : '') + marked + (to < body.length ? '…' : '');
}

/** Every Note and Todo in a Folder, at any depth: what Search reads. */
function searchedItemsIn(folder: Folder): (Note | TodoItem)[] {
  return leavesIn(folder).filter((item): item is Note | TodoItem => item.kind !== 'drawing');
}

/** What Search keeps of a file's text: its body, its Tags as written, whether it is a Bookmark, its Link targets, and a Todo's Scheduled tasks. */
type Kept = {
  body: string;
  tags: string[];
  /** The Tags typed in the body, lower-cased. */
  typed: string[];
  bookmark: boolean;
  links: string[];
  scheduled: Scheduled[] | null;
};

/** What Search keeps of the Note or Todo at `path` holding `text`. A Todo that is not JSON keeps its Title alone; one that fails its check in another way is searched by what of it can be read, as the Task list shows it. */
function keptOf(path: string, text: string): Kept {
  if (isTodo(path)) {
    // Links resolve to a Todo; it holds none, and a Tag typed in a Task is not a Tag (spec section 27).
    const read = readTodo(text);
    const { todo } = read;
    return {
      body: todo ? searchTextOf(todo) : '',
      tags: todo ? [...todo.tags] : [],
      typed: [],
      bookmark: todo?.bookmark === true,
      links: [],
      scheduled: scheduledIn(read),
    };
  }
  const lf = text.replace(/\r\n/g, '\n'); // the Frontmatter readers take `\n` line ends
  const body = lf.slice(Math.max(frontmatterEnd(lf), 0));
  return {
    body,
    tags: tags(lf),
    typed: tagsIn(body),
    bookmark: isBookmarked(lf),
    links: targetsIn(text, path),
    scheduled: null,
  };
}

/** Neuron's own copy of a file's text, and the modified date the file had with it (`keep.ts`). */
export type KeptCopy = { modified: number; text: string };

/**
 * The Search index of one Notebook: a disposable SQLite FTS5 database at `file`, rebuilt from the
 * Notes and Todos whenever it is missing or broken. Writes run in short steps so main is never held up for long.
 * Every Note it reads, it reads through `read`; `kept` gives the kept copy of one it may not read.
 */
export function searchIndex(
  file: string,
  notebook: string,
  read: (path: string) => Promise<string> = (path) => readFile(join(notebook, path), 'utf8'),
  kept: (path: string) => KeptCopy | undefined = () => undefined,
) {
  const db = open(file);
  const upsert = db.prepare(
    'INSERT INTO files (path, modified, hash, bookmark, links, scheduled) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (path) DO UPDATE SET modified = excluded.modified, hash = excluded.hash, bookmark = excluded.bookmark, links = excluded.links, scheduled = excluded.scheduled RETURNING id',
  );
  const selectBookmarks = db.prepare('SELECT path FROM files WHERE bookmark = 1');
  const selectScheduled = db.prepare(
    "SELECT path, scheduled FROM files WHERE scheduled IS NOT NULL AND scheduled != '[]' AND NOT (path > ? AND path < ?) ORDER BY path",
  );
  const selectTags = db.prepare('SELECT DISTINCT tag FROM tags ORDER BY tag');
  const selectHash = db.prepare('SELECT hash FROM files WHERE path = ?');
  const selectModified = db.prepare('SELECT modified FROM files WHERE path = ?');
  const selectLinks = db.prepare("SELECT path, links FROM files WHERE links != '[]'");
  const selectStored = db.prepare(
    'SELECT files.modified, files.links, notes.body FROM files JOIN notes ON notes.rowid = files.id WHERE files.path = ?',
  );
  // Every path that starts with `dir/`: those sort from `dir/` up to `dir0`, as `0` follows `/`.
  const selectUnder = db.prepare('SELECT path FROM files WHERE path > ? AND path < ?');
  const removeFile = db.prepare('DELETE FROM files WHERE path = ? RETURNING id');
  const movePath = db.prepare('UPDATE files SET path = ? WHERE path = ? RETURNING id');
  const retitle = db.prepare('UPDATE notes SET title = ? WHERE rowid = ?');
  const removeText = db.prepare('DELETE FROM notes WHERE rowid = ?');
  const addText = db.prepare('INSERT INTO notes (rowid, title, body, tags) VALUES (?, ?, ?, ?)');
  const removeTags = db.prepare('DELETE FROM tags WHERE id = ?');
  const addTag = db.prepare('INSERT OR IGNORE INTO tags (tag, id) VALUES (?, ?)');
  // The Notes with every Tag in the JSON list :tags, of which there are :tagCount.
  const withTags = `SELECT id FROM tags WHERE tag IN (SELECT value FROM json_each(:tags))
    GROUP BY id HAVING count(*) = :tagCount`;
  // Whether a Note is in the Archive: its path sorts from `:archive/` up to `:archive0`, as above.
  const inArchive = '(files.path > :lo AND files.path < :hi) = :archived';
  // Words in the Title first, then bm25 over Title, body and Tags, then the newer Note. The page is
  // picked before snippet() runs, which would otherwise run on every match.
  const select = db.prepare(`
    WITH page AS (
      SELECT notes.rowid AS id, files.path, files.modified, rank AS score,
        notes.rowid IN (SELECT rowid FROM notes WHERE notes MATCH :inTitle) AS inTitle
      FROM notes JOIN files ON files.id = notes.rowid
      WHERE notes MATCH :match AND (:tagCount = 0 OR notes.rowid IN (${withTags})) AND ${inArchive}
      ORDER BY inTitle DESC, score, files.modified DESC
      LIMIT ${PAGE} OFFSET :offset
    )
    SELECT page.path,
      highlight(notes, 0, :start, :end) AS title,
      CASE WHEN length(notes.body) > ${LONG} THEN NULL ELSE snippet(notes, 1, :start, :end, '…', 12) END AS excerpt,
      CASE WHEN length(notes.body) > ${LONG} THEN notes.body END AS body
    FROM page JOIN notes ON notes.rowid = page.id
    WHERE notes MATCH :match
    ORDER BY page.inTitle DESC, page.score, page.modified DESC
  `);
  // Tags alone: every Note with them, newest first, with the first line of the body as its excerpt.
  const selectTagged = db.prepare(`
    WITH page AS (
      SELECT files.id, files.path, files.modified FROM files
      WHERE files.id IN (${withTags}) AND ${inArchive}
      ORDER BY files.modified DESC
      LIMIT ${PAGE} OFFSET :offset
    )
    SELECT path, title, substr(start, 1, min(instr(start || char(10), char(10)) - 1, 160)) AS excerpt
    FROM (
      SELECT page.path, page.modified, notes.title, ltrim(notes.body, char(9, 10, 13, 32)) AS start
      FROM page JOIN notes ON notes.rowid = page.id
    )
    ORDER BY modified DESC
  `);
  const countMatched = db.prepare(`
    SELECT count(*) AS n FROM notes JOIN files ON files.id = notes.rowid
    WHERE notes MATCH :match AND (:tagCount = 0 OR notes.rowid IN (${withTags})) AND ${inArchive}`);
  const countTagged = db.prepare(
    `SELECT count(*) AS n FROM files WHERE files.id IN (${withTags}) AND ${inArchive}`,
  );
  let indexing: SearchResults['indexing'] = null;
  /** How many writes Neuron has made to Search so far; `mark` gives it, to tell a sync what came after its walk. */
  let version = 0;
  /** Each Note saved, moved or dropped by Neuron, at its write's `version`: a sync's older walk and reads must not undo it. */
  const writtenAt = new Map<string, number>();
  const written = (path: string) => void writtenAt.set(path, ++version);

  function write(change: () => void) {
    db.exec('BEGIN');
    try {
      change();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function put(path: string, modified: number, text: string) {
    const kept = keptOf(path, text);
    const { id } = upsert.get(
      path,
      modified,
      contentHash(text),
      kept.bookmark ? 1 : 0,
      JSON.stringify(kept.links),
      kept.scheduled && JSON.stringify(kept.scheduled),
    ) as { id: number };
    removeText.run(id);
    addText.run(id, titleOf(path), kept.body, kept.tags.join(' '));
    removeTags.run(id);
    for (const tag of [...kept.tags.map((t) => t.toLowerCase()), ...kept.typed])
      addTag.run(tag, id);
  }

  /** Each of `paths` as now on disk: its text (from `texts` when Neuron just wrote it) and modified time, 'gone', or null when it cannot be read. */
  async function load(paths: readonly string[], texts: ReadonlyMap<string, string>) {
    const notes: ({ text: string; mtimeMs: number } | 'gone' | null)[] = [];
    for (let i = 0; i < paths.length; i += BATCH)
      notes.push(
        ...(await Promise.all(
          paths.slice(i, i + BATCH).map(async (path) => {
            try {
              const [text, { mtimeMs }] = await Promise.all([
                texts.get(path) ?? read(path),
                stat(join(notebook, path)),
              ]);
              return { text, mtimeMs };
            } catch (error) {
              return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'gone' : null;
            }
          }),
        )),
      );
    return notes;
  }

  /**
   * Follows what Neuron did to Notes, in one write however many (a batch's thousand): takes `dropped`
   * out unread (online-only, or trashed), follows each of `moved` [from, to] unread, as a move changes
   * the path and maybe the Title, never the text, and reindexes `changed`, which Neuron saved, created
   * or removed. A Note not indexed at `from` is read at `to` instead. `texts` holds what Neuron just
   * wrote, by path, so those are not read again. Call it after the files are written. A Note that
   * cannot be read is left as it was.
   */
  async function apply({
    dropped = [],
    moved = [],
    changed = [],
    texts = new Map(),
  }: {
    dropped?: readonly string[];
    moved?: readonly (readonly [string, string])[];
    changed?: readonly string[];
    texts?: ReadonlyMap<string, string>;
  }) {
    const real = moved.filter(([from, to]) => from !== to);
    const unknown = real.filter(([from]) => !selectHash.get(from)).map(([, to]) => to);
    const paths = [...new Set([...unknown, ...changed])];
    const reading = new Set(paths);
    const notes = await load(paths, texts);
    const late: string[] = [];
    write(() => {
      for (const path of dropped) {
        written(path);
        drop(path);
      }
      for (const [from, to] of real) {
        written(from);
        written(to);
        drop(to); // a row left at `to` would block the move
        const row = movePath.get(to, from) as { id: number } | undefined;
        if (!row) {
          if (!reading.has(to)) late.push(to); // dropped since it was looked up
        } else if (titleOf(from) !== titleOf(to)) retitle.run(titleOf(to), row.id);
      }
      paths.forEach((path, i) => {
        written(path);
        const note = notes[i];
        if (note === 'gone') drop(path);
        else if (note) put(path, note.mtimeMs, note.text);
      });
    });
    if (late.length) await apply({ changed: late, texts });
  }

  /** Indexes Notes whose text and modified date the caller has already read, in one write, without reading them again. */
  function updateWith(notes: readonly { path: string; text: string; modified: number }[]) {
    write(() =>
      notes.forEach(({ path, text, modified }) => {
        written(path);
        put(path, modified, text);
      }),
    );
  }

  function drop(path: string) {
    const row = removeFile.get(path) as { id: number } | undefined;
    if (row) {
      removeText.run(row.id);
      removeTags.run(row.id);
    }
  }

  return {
    /** Neuron's writes so far: a walk takes it before it reads the Notebook, for its `sync`. */
    mark: () => version,

    /**
     * Brings the index in line with the Notebook as just read: new and changed Notes in, gone ones
     * out. `since` is the `mark` taken before `tree` was read: a Note Neuron wrote after it is newer
     * than the walk and is left as Neuron wrote it.
     */
    async sync(tree: Folder, onProgress?: () => void, since = version) {
      const newer = (path: string) => (writtenAt.get(path) ?? 0) > since;
      // An online-only Note is never read, which would wait on the cloud: it stays as indexed until
      // its download arrives (spec section 16). A Todo not indexed, or behind the copy Neuron keeps
      // of it, is indexed from that copy, so the Right sidebar lists what is known of it.
      const notes = searchedItemsIn(tree);
      const known = new Map(
        (
          db.prepare('SELECT path, modified FROM files').all() as {
            path: string;
            modified: number;
          }[]
        ).map((row) => [row.path, row.modified]),
      );
      const live = new Set(notes.map((note) => note.path));
      write(() => {
        for (const path of known.keys()) if (!live.has(path) && !newer(path)) drop(path);
      });
      const copies = notes.flatMap(({ path, modified, online }) => {
        const at = known.get(path);
        if (!online || !isTodo(path) || at === modified || newer(path)) return [];
        const copy = kept(path);
        return copy && (at === undefined || copy.modified === modified) ? [{ path, ...copy }] : [];
      });
      if (copies.length)
        write(() => copies.forEach((copy) => put(copy.path, copy.modified, copy.text)));
      const stale = notes.filter(
        (note) => !note.online && known.get(note.path) !== note.modified && !newer(note.path),
      );
      indexing = { done: 0, total: stale.length };
      for (let i = 0; i < stale.length; i += BATCH) {
        const batch = stale.slice(i, i + BATCH);
        const texts = await Promise.all(batch.map((note) => read(note.path).catch(() => null)));
        write(() =>
          batch.forEach((note, j) => {
            const text = texts[j];
            if (newer(note.path)) return; // written since the walk: newer than this read
            if (text == null) drop(note.path); // gone since the tree was read
            else put(note.path, note.modified, text);
          }),
        );
        indexing = { done: i + batch.length, total: stale.length };
        onProgress?.();
        await new Promise(setImmediate);
      }
      indexing = null;
      // Older writes no longer matter to any sync: each walks after this one's mark.
      for (const [path, at] of writtenAt) if (at <= since) writtenAt.delete(path);
      onProgress?.();
    },

    updateWith,

    apply,

    /** Indexes a Note Neuron just wrote as `text`, modified at `modified`, without reading it back. */
    saved: (path: string, modified: number, text: string) =>
      write(() => {
        written(path);
        put(path, modified, text);
      }),

    /** Takes Notes out of Search without reading them: they went into the Trash, or are gone. */
    drop: (...paths: string[]) =>
      write(() =>
        paths.forEach((path) => {
          written(path);
          drop(path);
        }),
      ),

    /** The hash of a Note's contents as last indexed (`contentHash`), or undefined when it is not in the index. */
    hashOf: (path: string) => (selectHash.get(path) as { hash: string } | undefined)?.hash,

    /** When the Note was modified as last indexed, or undefined when it is not in the index. */
    modifiedOf: (path: string) =>
      (selectModified.get(path) as { modified: number } | undefined)?.modified,

    /**
     * Each indexed Note's Link targets as written, by path, taken from the same read as its text: a
     * moved Note keeps the targets read at its old path, as the Link index does. Notes with no Links
     * are omitted.
     */
    links: () =>
      new Map(
        (selectLinks.all() as { path: string; links: string }[]).map((row) => [
          row.path,
          JSON.parse(row.links) as string[],
        ]),
      ),

    /**
     * What Search keeps of the Note at `path`: when it was modified as read, its Link targets as read
     * there, and its text after the Frontmatter. Undefined when it is not indexed.
     */
    stored(path: string) {
      const row = selectStored.get(path) as
        | { modified: number; links: string; body: string }
        | undefined;
      return row && { ...row, links: JSON.parse(row.links) as string[] };
    },

    /** The bookmarked Notes and Todos, by path, as indexed so far. */
    bookmarks: () => (selectBookmarks.all() as { path: string }[]).map((row) => row.path),

    /**
     * The Scheduled tasks of each Todo that has any, by path, as indexed so far, leaving out the
     * Todos in the `archive` folder. Trashed Todos are never indexed.
     */
    scheduled: (archive = ''): Record<string, Scheduled[]> =>
      Object.fromEntries(
        (
          selectScheduled.all(`${archive}/`, `${archive}0`) as { path: string; scheduled: string }[]
        ).map((row) => [row.path, JSON.parse(row.scheduled) as Scheduled[]]),
      ),

    /** The Notebook's Tags, lower-cased, once each, as indexed so far. */
    tags: () => (selectTags.all() as { tag: string }[]).map((row) => row.tag),

    /** The indexed Notes anywhere under the Folder `dir`. */
    under: (dir: string) =>
      (selectUnder.all(`${dir}/`, `${dir}0`) as { path: string }[]).map((row) => row.path),

    /**
     * The best 50 Notes for what was typed, from `offset`, with what is indexed so far. Notes in the
     * `archive` folder are left out and counted with the first page, or with `archived`, only they show.
     */
    search(query: string, offset: number, archive = '', archived = false): SearchResults {
      const phrases = matchQuery(query);
      const filters = tagFilters(query);
      const tagged = {
        tags: JSON.stringify(filters),
        tagCount: filters.length,
        lo: `${archive}/`,
        hi: `${archive}0`,
      };
      const match = { ...tagged, match: phrases.join(' ') };
      const hits = phrases.length
        ? (
            select.all({
              ...match,
              offset,
              archived: Number(archived),
              start: MATCH_START,
              end: MATCH_END,
              inTitle: phrases.map((phrase) => `title : ${phrase}`).join(' '),
            }) as (SearchHit & { body: string | null })[]
          )
            .map(({ body, ...hit }) =>
              body === null ? hit : { ...hit, excerpt: excerptOf(body, phrases) },
            )
            .map((hit) => (isTodo(hit.path) ? { ...hit, excerpt: taskExcerpt(hit.excerpt) } : hit))
        : filters.length
          ? (selectTagged.all({ ...tagged, offset, archived: Number(archived) }) as SearchHit[])
          : [];
      const count = (statement: typeof countTagged, params: Record<string, string | number>) =>
        (statement.get({ ...params, archived: 1 }) as { n: number }).n;
      const inArchive =
        archived || offset > 0 || !archive
          ? 0
          : phrases.length
            ? count(countMatched, match)
            : filters.length
              ? count(countTagged, tagged)
              : 0;
      return { hits, indexing, archived: inArchive };
    },

    close: () => db.close(),
  };
}
