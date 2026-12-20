// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockService } from '../mock/index';
import type { SeatingAdapter } from '../picker/index';
import { FRESH, T0, THEATRE, ids } from '../picker/rig.test';
import { SeatPicker, useSeatPickerState, type SeatPickerHandle } from './index';

afterEach(() => { cleanup(); vi.useRealTimers(); });
const advance = (ms = 0): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function Host({ adapter, shown = true }: { adapter: SeatingAdapter; shown?: boolean }) {
  const [handle, setHandle] = useState<SeatPickerHandle | null>(null);
  const state = useSeatPickerState(handle);
  return (
    <>
      {shown ? <SeatPicker ref={setHandle} adapter={adapter} /> : null}
      <output data-testid="busy">{state === null ? 'none' : String(state.busy)}</output>
      <output data-testid="left">{state?.remainingSeconds ?? ''}</output>
    </>
  );
}

describe('useSeatPickerState', () => {
  it('follows busy and the time left of the picker a callback ref holds, under strict mode', async () => {
    vi.useFakeTimers({ now: T0 });
    const service = createMockService({ chart: THEATRE, now: () => Date.now(), lifetimesMs: FRESH, latencyMs: 100 });
    const view = render(<StrictMode><Host adapter={service.adapter('buyer-1')} /></StrictMode>);
    // Three answers of 100 ms: the map; the chart and availability; then the look for the buyer's live hold, which the
    // mock answers (readCurrentHold), and the store is busy until it is in.
    await advance(100);
    await advance(100);
    await advance(100);
    expect(view.getByTestId('busy').textContent).toBe('false');
    await act(async () => { view.container.querySelector<HTMLButtonElement>('button[aria-expanded]')?.click(); });
    await advance(100);
    await act(async () => { view.container.querySelector<HTMLButtonElement>('button[data-seat="S1-B-3"]')?.click(); });
    expect(view.getByTestId('busy').textContent).toBe('true');
    await advance(100);
    expect(view.getByTestId('busy').textContent).toBe('false');
    expect(view.getByTestId('left').textContent).toBe('600');
    await advance(1000);
    expect(view.getByTestId('left').textContent).toBe('599');
  });

  it('answers null with no handle, and null again once the component is gone', async () => {
    vi.useFakeTimers({ now: T0 });
    const service = createMockService({ chart: THEATRE, now: () => Date.now(), lifetimesMs: FRESH });
    const adapter = service.adapter('buyer-1');
    const view = render(<Host adapter={adapter} shown={false} />);
    expect(view.getByTestId('busy').textContent).toBe('none');
    view.rerender(<Host adapter={adapter} />);
    await advance();
    expect(view.getByTestId('busy').textContent).toBe('false');
    view.rerender(<Host adapter={adapter} shown={false} />);
    await advance();
    expect(view.getByTestId('busy').textContent).toBe('none');
  });

  it('follows the picker of a callback ref written inline, which React hands the handle again at every drawing, under strict mode', async () => {
    vi.useFakeTimers({ now: T0 });
    const service = createMockService({ chart: THEATRE, now: () => Date.now(), lifetimesMs: FRESH });
    function Inline({ adapter }: { adapter: SeatingAdapter }) {
      const [handle, setHandle] = useState<SeatPickerHandle | null>(null);
      const state = useSeatPickerState(handle);
      return (
        <>
          <SeatPicker ref={(made) => setHandle(made)} adapter={adapter} />
          <output data-testid="seats">{state === null ? 'none' : ids(state.hold).join(' ')}</output>
        </>
      );
    }
    const view = render(<StrictMode><Inline adapter={service.adapter('buyer-1')} /></StrictMode>);
    await advance();
    expect(view.getByTestId('seats').textContent).toBe('');
    await act(async () => { view.container.querySelector<HTMLButtonElement>('button[aria-expanded]')?.click(); });
    await advance();
    await act(async () => { view.container.querySelector<HTMLButtonElement>('button[data-seat="S1-B-3"]')?.click(); });
    await advance();
    expect(view.getByTestId('seats').textContent).toBe('S1-B-3');
  });

  it('renders on a server: no picker, and null', () => {
    const service = createMockService({ chart: THEATRE, now: () => Date.now(), lifetimesMs: FRESH });
    const html = renderToString(<Host adapter={service.adapter('buyer-1')} />);
    expect(html).toContain('>none</output>');
  });
});
