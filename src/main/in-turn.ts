/** Each file's or folder's latest save, by path. */
const saving = new Map<string, Promise<void>>();

/**
 * Runs `save` once every save of `path` asked for before it is done, refused or not: a save reads,
 * changes and replaces a whole file, so two at once would lose one.
 */
export function inTurn<T>(path: string, save: () => Promise<T>): Promise<T> {
  const saved = (saving.get(path) ?? Promise.resolve()).then(save);
  const settled = saved.then(
    () => {},
    () => {},
  );
  saving.set(path, settled);
  // The last save forgets itself once done, so the map holds only paths mid-save.
  void settled.then(() => saving.get(path) === settled && saving.delete(path));
  return saved;
}
