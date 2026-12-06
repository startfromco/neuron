import { describe, expect, it } from 'vitest';
import { byName, conflicted, type Note } from './notebook';

describe('conflicted', () => {
  it("recognises Dropbox's form and Neuron's own", () => {
    expect(conflicted("Plan (Dev's conflicted copy 2026-12-06).md")).toBe(true);
    expect(conflicted('Work/Plan (conflicted copy 2026-12-06 2).md')).toBe(true);
    expect(conflicted('Plan (Conflicted Copy 2026-12-06).md')).toBe(true);
  });

  it('needs the words in the trailing brackets', () => {
    expect(conflicted('Plan.md')).toBe(false);
    expect(conflicted('conflicted copy of Plan.md')).toBe(false);
    expect(conflicted('Plan (conflicted copy) draft.md')).toBe(false);
    expect(conflicted('Plan (draft).md')).toBe(false);
  });
});

describe('byName', () => {
  const note = (name: string): Note => ({ kind: 'note', name, path: `${name}.md`, modified: 0 });

  it('puts a Conflicted copy right after its original', () => {
    const names = ['Plan B', "Plan (Dev's conflicted copy 2026-12-06)", 'Plan', 'Plan 2'];
    expect(
      names
        .map(note)
        .sort(byName)
        .map((n) => n.name),
    ).toEqual(['Plan', "Plan (Dev's conflicted copy 2026-12-06)", 'Plan 2', 'Plan B']);
  });
});
