import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { Item } from '../shared/notebook';
import { RowIcon } from './rowIcon';

const icon = (item: Item) => renderToStaticMarkup(createElement(RowIcon, { item }));
const file = (kind: 'note' | 'drawing', path: string): Item => ({
  kind,
  name: path,
  path,
  modified: 0,
});

test('a Note, a Drawing and each kind of Attachment get their own Lucide icon', () => {
  expect(icon(file('note', 'Work/Plan.md'))).toContain('lucide-file-text');
  expect(icon(file('drawing', 'Work/Plan.excalidraw'))).toContain('lucide-pen-tool');
  // Attachments are Note-shaped rows that keep their extension.
  expect(icon(file('note', '.attachment/photo.PNG'))).toContain('lucide-file-image');
  expect(icon(file('note', '.attachment/scan.pdf'))).toContain('lucide-file-type');
  expect(icon(file('note', '.attachment/data.csv'))).toContain('lucide-file"');
});

test('a Folder gets no icon, only its chevron', () => {
  expect(icon({ kind: 'folder', name: 'Work', path: 'Work', children: [] })).toBe('');
});

test('an icon is 14px with the chevron stroke and takes the media slot grey: no colour of its own', () => {
  const svg = icon(file('note', 'Plan.md'));
  expect(svg).toContain('width="14"');
  expect(svg).toContain('stroke-width="2"');
  expect(svg).toContain('stroke="currentColor"');
  expect(svg).not.toMatch(/class="[^"]*\b(text|stroke|fill)-/);
  expect(svg).not.toMatch(/\b(fill|stroke)="(?!none|currentColor)/);
});
