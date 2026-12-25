import { createElement } from 'react';
import {
  File,
  FileImage,
  FileText,
  FileType,
  ListTodo,
  PenTool,
  type LucideIcon,
} from 'lucide-react';
import { isDrawing, isTodo, type Item } from '../shared/notebook';

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|heic|tiff?)$/i;

/** A file's icon by kind: a Note, a Drawing, a Todo, or an Attachment as an image, a PDF or any other. */
export const fileIcon = (path: string): LucideIcon =>
  isDrawing(path)
    ? PenTool
    : isTodo(path)
      ? ListTodo
      : path.endsWith('.md')
        ? FileText
        : IMAGE.test(path)
          ? FileImage
          : /\.pdf$/i.test(path)
            ? FileType
            : File;

/** The icon in a row's media slot: 14px, the chevron's stroke, and the slot's grey. Folders have only their chevron. */
export function RowIcon({ item }: { item: Item }) {
  return item.kind === 'folder'
    ? null
    : createElement(fileIcon(item.path), { size: 14, strokeWidth: 2 });
}
