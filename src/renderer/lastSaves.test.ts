import { expect, test } from 'vitest';
import type { ThemeEdit } from '../shared/themeFile';
import { lastSaves } from './lastSaves';
import { savesOut } from './savesOut';
import { themeEdits } from './themeEdits';

const settle = () => new Promise((ok) => setTimeout(ok));

/** A closing window whose saves wait until a test answers them, in the order sent, and one field. */
function setup() {
  const sent: { what: string; answer: (ok: boolean) => void }[] = [];
  const send = (what: string) => new Promise<boolean>((done) => sent.push({ what, answer: done }));
  const files = { Mine: '{ "dark": {} }' };
  const settings = savesOut();
  const colours = themeEdits(files, {
    save: async (edit) => {
      if (!(await send(`colour ${edit.colour}`))) throw new Error('read-only');
      return files;
    },
    show: () => {},
    refused: () => {},
  });
  /** What leaving the field saves; null when nothing is typed in it. */
  let typed: (() => void) | null = null;
  const leave = () => {
    const save = typed;
    typed = null;
    save?.();
  };
  return {
    sent,
    leave,
    settings,
    colours,
    typeColour: (colour: string) => {
      const edit: ThemeEdit = { name: 'Mine', scheme: 'dark', role: 'canvas', colour };
      typed = () => colours.change(edit);
    },
    typeSetting: (what: string) => (typed = () => settings.add(send(what))),
  };
}

test('a colour typed during the last wait is saved before the window goes', async () => {
  const { sent, leave, settings, colours, typeColour, typeSetting } = setup();
  typeSetting('zoom');
  const closed = lastSaves(leave, settings, colours);
  await settle();
  typeColour('#111111');
  sent[0]!.answer(true);
  await settle();
  expect(sent.map((s) => s.what)).toEqual(['zoom', 'colour #111111']);
  sent[1]!.answer(true);
  expect(await closed).toBe(true);
});

test('a Setting typed while a colour is saved is waited for too', async () => {
  const { sent, leave, settings, colours, typeColour, typeSetting } = setup();
  typeColour('#111111');
  const closed = lastSaves(leave, settings, colours);
  await settle();
  typeSetting('zoom');
  sent[0]!.answer(true);
  await settle();
  expect(sent.map((s) => s.what)).toEqual(['colour #111111', 'zoom']);
  sent[1]!.answer(false);
  expect(await closed).toBe(true);
  expect(settings.refused()).toBe(1);
});

test('a refused colour ends the wait, and says so', async () => {
  const { sent, leave, settings, colours, typeColour } = setup();
  typeColour('#111111');
  const closed = lastSaves(leave, settings, colours);
  await settle();
  sent[0]!.answer(false);
  expect(await closed).toBe(false);
});
