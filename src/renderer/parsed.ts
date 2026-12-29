import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

/**
 * `state` with its Note parsed to the end, or as it is when that takes more than `timeout`
 * milliseconds. `ensureSyntaxTree` alone is not enough: it finishes the parse, but `syntaxTree` of
 * the same state stays the unfinished one until its next transaction.
 */
export function parsed(state: EditorState, timeout = 50): EditorState {
  const tree = ensureSyntaxTree(state, state.doc.length, timeout);
  return tree && tree !== syntaxTree(state) ? state.update({}).state : state;
}
