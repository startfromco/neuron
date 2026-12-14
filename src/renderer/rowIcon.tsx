import { createElement } from 'react';
import { File, FileImage, FileText, FileType, PenTool } from 'lucide-react';
import type { Item } from '../shared/notebook';

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|heic|tiff?)$/i;

/** A row's icon by kind; an Attachment is a Note-shaped row that keeps its extension. Folders have only their chevron. */
const iconOf = (item: Item) =>
  item.kind === 'folder'
    ? null
    : item.kind === 'drawing'
      ? PenTool
      : item.path.endsWith('.md')
        ? FileText
        : IMAGE.test(item.path)
          ? FileImage
          : /\.pdf$/i.test(item.path)
            ? FileType
            : File;

/** The icon in a row's media slot: 14px, the chevron's stroke, and the slot's grey. */
export function RowIcon({ item }: { item: Item }) {
  const icon = iconOf(item);
  return icon && createElement(icon, { size: 14, strokeWidth: 2 });
}
