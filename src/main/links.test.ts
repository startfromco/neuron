import { expect, test } from 'vitest';
import { linkIndex } from './links';

test('Notes removed one by one cost themselves, not the Notebook: far less than taking it in again', async () => {
  const paths = Array.from({ length: 50_000 }, (_, i) => `F${i % 100}/Note ${i}.md`);
  const links = linkIndex();
  let started = performance.now();
  await links.build(paths, async () => new Map([['F1/Note 1.md', ['Note 2']]]));
  const building = performance.now() - started;

  started = performance.now();
  for (let i = 0; i < 1000; i++) links.gone(`F${i % 100}/Note ${i}.md`);
  const removing = performance.now() - started;

  expect(links.linkables()).toEqual(paths.slice(1000));
  expect(links.linksTo(['F2/Note 2.md'])).toEqual([]); // the Note that linked to it is gone
  links.gone('F50'); // a Folder: everything under it
  expect(links.linkables()).toHaveLength(49_000 - 490);
  expect(removing).toBeLessThan(building);
});
