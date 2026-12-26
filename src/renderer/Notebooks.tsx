/** The Notebooks at the top of the Right sidebar (spec section 7), and the Avatar their rows and the corner draw. */
import { useSyncExternalStore, type ComponentProps } from 'react';
import { Button } from '@/components/ui/button';
import type { ListedNotebook } from '../shared/notebook';
import { keepFocus, SidebarRow, type Sidebar } from './SidebarPanel';
import { Tip } from './Tip';

/** A Notebook's Avatar Setting, or its name's first letter, in a circle; `className` gives its size and fill. */
export const Avatar = ({
  name,
  avatar,
  className,
  ...props
}: { name: string; avatar: string } & ComponentProps<'span'>) => (
  <span
    className={`flex shrink-0 items-center justify-center rounded-full text-pencil text-label font-[600] select-none ${className}`}
    {...props}
  >
    {avatar || Array.from(name)[0]?.toUpperCase()}
  </span>
);

// The list main last gave, kept while a newer one is asked for, so nothing waits and no row flickers.
let listed: ListedNotebook[] = [];
let asked = 0;
const listeners = new Set<() => void>();
const refresh = () => {
  const ask = ++asked;
  void window.neuron.listedNotebooks().then(
    (list) => {
      if (ask !== asked) return; // a newer one is on its way
      listed = list;
      for (const changed of listeners) changed();
    },
    () => {}, // the list as it was
  );
};
// Asked for as the page loads, so the rows are there with the page's first frame.
refresh();
const look = () => window.neuron.lookAtNotebooks();
function subscribe(changed: () => void) {
  listeners.add(changed);
  const stop = window.neuron.onListedNotebooks(refresh);
  // A drive may have come or gone, or an Avatar changed, while the window was behind. Never as the
  // sidebar shows, which reads nothing.
  window.addEventListener('focus', look);
  return () => {
    listeners.delete(changed);
    stop();
    window.removeEventListener('focus', look);
  };
}

export function Notebooks({
  bar,
  notebook,
  avatar,
  onOpen,
}: {
  bar: Sidebar;
  /** The name of the Notebook showing. */
  notebook: string;
  /** Its Avatar Setting. */
  avatar: string;
  /** Runs Open Notebook. */
  onOpen: () => void;
}) {
  const rows = useSyncExternalStore(subscribe, () => listed);
  // The first is the one showing, whose name and Avatar the window knows itself.
  const [showing = { path: '', name: notebook, label: notebook }, ...others] = rows;
  const tabIndex = bar.visible ? 0 : -1;
  return (
    <section className="shrink-0" aria-labelledby="notebooks-heading">
      <h2
        id="notebooks-heading"
        className="mt-1 mx-0 mb-1.5 px-1 truncate text-pencil text-label font-semibold"
      >
        Notebooks
      </h2>
      {[{ ...showing, avatar }, ...others].map((n, i) => {
        const lit = i === 0;
        const clash = n.label !== n.name;
        const row = (
          <SidebarRow
            key={n.path}
            mark={
              <Avatar
                name={n.name}
                avatar={n.avatar}
                className={`size-5 ${lit ? 'bg-found' : 'bg-highlight'}`}
                aria-hidden
              />
            }
            lit={lit}
            tabIndex={tabIndex}
            aria-label={n.label}
            onClick={(e) => {
              // The second click of a double-click may land on another row, once the first has switched.
              if (lit || e.detail > 1) return;
              bar.hide();
              void window.neuron.switchNotebook(n.path);
            }}
          >
            <span className={clash ? 'shrink-0 max-w-3/5 truncate' : 'min-w-0 truncate'}>
              {n.name}
            </span>
            {/* Its Folder, cut at the front: the end is what tells two apart. */}
            {clash && (
              <span className="min-w-0 truncate text-graphite" dir="rtl">
                <bdi dir="ltr">{n.path.slice(0, n.path.lastIndexOf('/'))}</bdi>
              </span>
            )}
          </SidebarRow>
        );
        return clash ? (
          <Tip key={n.path} label={n.path} side="left">
            {row}
          </Tip>
        ) : (
          row
        );
      })}
      <Button
        variant="bordered"
        size="action"
        className="mt-2 w-full"
        tabIndex={tabIndex}
        onMouseDown={keepFocus}
        onClick={() => {
          onOpen();
          bar.hide();
        }}
      >
        {/* Larger than the panel's 13px, which the button itself would take. */}
        <span className="text-ui">Open Notebook</span>
      </Button>
    </section>
  );
}
