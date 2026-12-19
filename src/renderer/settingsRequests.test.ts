import { describe, expect, it } from 'vitest';
import { DEFAULTS, zoomed } from '../shared/settings';
import { settingsRequests } from './settingsRequests';

describe('settingsRequests', () => {
  it('steps a second zoom press from the first, before the first save answers', () => {
    const requests = settingsRequests({ ...DEFAULTS, zoom: 100 });
    const first = requests.ask((s) => ({ zoom: zoomed(s.zoom, 1) }));
    const second = requests.ask((s) => ({ zoom: zoomed(s.zoom, 1) }));
    expect(first.changes).toEqual({ zoom: 110 });
    expect(second.changes).toEqual({ zoom: 120 });
    // The first answer lands while the second save is still out: the latest stays the second's.
    first.answered({ ...DEFAULTS, zoom: 110 });
    expect(requests.latest().zoom).toBe(120);
    expect(requests.ask((s) => ({ textSize: s.textSize + 1 })).changes).toEqual({
      textSize: DEFAULTS.textSize + 1,
    });
  });

  it('forgets a refused save and steps from what main last answered', () => {
    const requests = settingsRequests({ ...DEFAULTS, zoom: 100 });
    const refused = requests.ask((s) => ({ zoom: zoomed(s.zoom, 1) }));
    refused.answered(null);
    expect(requests.ask((s) => ({ zoom: zoomed(s.zoom, -1) })).changes).toEqual({ zoom: 90 });
  });

  it('takes Settings changed by hand as the new base, under saves still out', () => {
    const requests = settingsRequests({ ...DEFAULTS, zoom: 100, textSize: 16 });
    requests.ask(() => ({ zoom: 130 }));
    requests.loaded({ ...DEFAULTS, zoom: 100, textSize: 20 });
    expect(requests.latest()).toMatchObject({ zoom: 130, textSize: 20 });
  });
});
