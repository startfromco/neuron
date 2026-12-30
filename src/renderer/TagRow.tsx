import { X } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { TAG, tagSuggestions } from '../shared/search-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Command, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';

type Props = {
  /** The Tags of the Note or Todo that shows, as its file has them. */
  tags: readonly string[];
  /** Nothing can change: the Tags show with no cross and no "+ tag". */
  readOnly: boolean;
  onAdd: (tag: string) => void;
  onRemove: (tag: string) => void;
  /** The "+ tag" field closed, by Enter or Esc: focus goes back to the text under the row. */
  onDone: () => void;
};

/** The tag row (DESIGN.md "Tag row") under a Title: plain muted `#tag` words, then a faint "+ tag". */
export function TagRow({ tags, readOnly, onAdd, onRemove, onDone }: Props) {
  const [adding, setAdding] = useState(false);
  if (readOnly && adding) setAdding(false);
  const addTagButton = useRef<HTMLButtonElement>(null);
  // The "+ tag" field: what is typed, the Notebook's Tags as fetched when it opened, the highlighted one.
  const [typed, setTyped] = useState('');
  const [known, setKnown] = useState<string[]>([]);
  const [picked, setPicked] = useState(-1);
  const offered = adding ? tagSuggestions(typed, [...tags], known) : [];
  const tagField = useRef<HTMLInputElement>(null);
  const pickedRow = useRef<HTMLDivElement>(null);
  const [tagList, setTagList] = useState('');
  const tagListEl = useCallback((el: HTMLDivElement | null) => setTagList(el?.id ?? ''), []);
  useLayoutEffect(() => {
    tagField.current?.setAttribute('aria-activedescendant', pickedRow.current?.id ?? '');
    pickedRow.current?.scrollIntoView({ block: 'nearest' });
  });
  const openTags = () => {
    setTyped('');
    setPicked(-1);
    setAdding(true);
    void window.neuron.tags().then(setKnown);
  };
  /** Adds `t` when it is a valid Tag, then closes the field and returns to the text. */
  const addTyped = (t: string) => {
    if (TAG.exec(t)?.[0] === t) onAdd(t);
    setAdding(false);
    onDone();
  };

  return (
    <div className="-mt-2.5 mb-6 flex flex-wrap items-baseline gap-2.5 text-small text-pencil">
      {tags.map((t) => (
        <span key={t} className="group">
          #{t}
          {!readOnly && (
            // Faded, not hidden: a hidden button takes no Tab. The overlay makes the 10px cross a 24px target.
            <Button
              type="button"
              className="relative ml-0.5 text-graphite opacity-0 group-hover:opacity-100 focus-visible:opacity-100 after:absolute after:-inset-[7px]"
              aria-label={`Remove tag ${t}`}
              onClick={(e) => {
                onRemove(t);
                // Pressed from the keyboard, focus goes on to "+ tag": this button is about to go.
                if (e.detail === 0) addTagButton.current?.focus();
              }}
            >
              <X size={10} strokeWidth={1.5} aria-hidden />
            </Button>
          )}
        </span>
      ))}
      {!readOnly &&
        (adding ? (
          // The Notebook's Tags that start with what is typed float under the field.
          <Popover open={offered.length > 0}>
            <PopoverAnchor asChild>
              <Input
                className="h-auto w-[12ch] rounded-none border-0 bg-transparent p-0"
                aria-label="New tag"
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- it is an input
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={offered.length > 0}
                aria-controls={tagList}
                ref={(el) => {
                  tagField.current = el;
                  el?.focus();
                }}
                value={typed}
                onChange={(e) => {
                  setTyped(e.currentTarget.value);
                  setPicked(-1);
                }}
                onBlur={() => setAdding(false)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') setPicked((i) => Math.min(i + 1, offered.length - 1));
                  else if (e.key === 'ArrowUp') setPicked((i) => Math.max(i - 1, -1));
                  else if (e.key === 'Enter')
                    addTyped(offered[picked] ?? typed.trim().replace(/^#/, ''));
                  else if (e.key === 'Escape') {
                    setAdding(false);
                    onDone();
                  } else return;
                  e.preventDefault(); // Esc closes the field, not the Note
                }}
              />
            </PopoverAnchor>
            <PopoverContent
              align="start"
              className="w-48 overflow-hidden"
              onOpenAutoFocus={(e) => e.preventDefault()} // typing stays in the field
            >
              <Command value={String(picked)} label="Tags" disablePointerSelection>
                <CommandList ref={tagListEl} label="Tags" className="max-h-[200px] p-1">
                  {offered.map((t, i) => (
                    <CommandItem
                      key={i}
                      ref={i === picked ? pickedRow : undefined}
                      value={String(i)}
                      className="text-small"
                      onMouseMove={() => setPicked(i)}
                      onMouseDown={(e) => e.preventDefault()} // keeps the field from blurring
                      onSelect={() => addTyped(t)}
                    >
                      #{t}
                    </CommandItem>
                  ))}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        ) : (
          <Button ref={addTagButton} type="button" className="text-graphite" onClick={openTags}>
            + tag
          </Button>
        ))}
    </div>
  );
}
