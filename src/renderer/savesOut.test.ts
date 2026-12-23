import { expect, test } from 'vitest';
import { savesOut } from './savesOut';

/** A save that waits until a test answers it. */
function held() {
  let answer = (_ok: boolean) => {};
  const save = new Promise<boolean>((done) => (answer = done));
  return { save, answer };
}

test('waits for a save that starts while it waits for another, and counts its refusal', async () => {
  const saves = savesOut();
  const [first, late] = [held(), held()];
  saves.add(first.save);
  let settled = false;
  const waiting = saves.settled().then(() => (settled = true));
  saves.add(late.save);
  first.answer(true);
  await new Promise((ok) => setTimeout(ok));
  expect(settled).toBe(false);
  late.answer(false);
  await waiting;
  expect(saves.any()).toBe(false);
  expect(saves.refused()).toBe(1);
});
