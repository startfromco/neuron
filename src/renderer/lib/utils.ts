import { createCn } from 'cn/config';

// Neuron's own scale names (theme.css), so `text-label` is a size and never loses to `text-ink`.
export const cn = createCn({
  extend: {
    theme: {
      text: ['label', 'small', 'ui', 'body', 'title'],
      radius: ['mark', 'field', 'row', 'float', 'palette'],
      shadow: ['float', 'palette'],
    },
  },
});
