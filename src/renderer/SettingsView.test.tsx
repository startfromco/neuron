import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import type { Update } from '../shared/notebook';
import { DEFAULTS } from '../shared/settings';
import { SettingsView } from './SettingsView';

// The controls, which the update line does not use.
const none = vi.hoisted(() => () => null);
vi.mock('@/lib/utils', () => ({ cn: none }));
vi.mock('@/components/ui/button', () => ({ Button: none }));
vi.mock('@/components/ui/checkbox', () => ({ Checkbox: none }));
vi.mock('@/components/ui/slider', () => ({ Slider: none }));
vi.mock('@/components/ui/input', () => ({ Input: none }));
vi.mock('@/components/ui/kbd', () => ({ Kbd: none }));
vi.mock('@/components/ui/label', () => ({ Label: none }));
vi.mock('@/components/ui/command', () => ({
  Command: none,
  CommandInput: none,
  CommandItem: none,
  CommandList: none,
}));
vi.mock('@/components/ui/popover', () => ({
  Popover: none,
  PopoverContent: none,
  PopoverTrigger: none,
}));
vi.mock('@/components/ui/select', () => ({
  CHOICE_CHEVRON: '',
  CHOICE_ROW: '',
  CHOICE_TICK: '',
  CHOICE_TRIGGER: '',
}));
vi.mock('./ChoiceField', () => ({ ChoiceField: none, ChoiceLabel: none }));
vi.mock('./Tip', () => ({ Tip: none }));

const settings = (update: Update | null) =>
  renderToStaticMarkup(
    <SettingsView
      loaded={{ settings: DEFAULTS, problem: null, ignored: [] }}
      commands={[]}
      themeRead={{ theme: {}, problem: null, faults: [] }}
      scheme="light"
      update={update}
      themes={[]}
      onSave={() => {}}
      onClose={() => {}}
    />,
  );

test('the update line names the new version and the command that installs it', () => {
  expect(settings({ version: '1.47.0', command: 'brew upgrade --cask neuron@pre' })).toContain(
    '>Neuron 1.47.0 is available. Update with brew upgrade --cask neuron@pre.<',
  );
});

test('no update shows no line', () => {
  expect(settings(null)).not.toContain('is available');
});
