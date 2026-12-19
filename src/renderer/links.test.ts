import { EditorState } from '@codemirror/state';
import { expect, test } from 'vitest';
import { resolverOf } from '../shared/resolver';
import { linkContext, relink } from './links';

const resolver = resolverOf(['Plan.md', 'Other.md']);
const state = EditorState.create({
  extensions: linkContext.init(() => ({ path: 'Plan.md', resolver, root: '/nb' })),
});

test('the same resolver and root give no new link context, so decorations are not rebuilt', () => {
  expect(relink(state, 'Plan.md', { resolver, root: '/nb' })).toBeNull();
});

test('a new resolver, root or path gives the new link context', () => {
  const next = resolverOf(['Plan.md', 'Other.md', 'New.md']);
  for (const [path, links] of [
    ['Plan.md', { resolver: next, root: '/nb' }],
    ['Plan.md', { resolver, root: '/elsewhere' }],
    ['Other.md', { resolver, root: '/nb' }],
  ] as const) {
    const effect = relink(state, path, links)!;
    expect(state.update({ effects: effect }).state.field(linkContext)).toEqual({ path, ...links });
  }
});
