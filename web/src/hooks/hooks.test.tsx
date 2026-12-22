import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixture } from '../fixtures/snapshot';
import { ago, summarise } from '../summary';
import { useConsoleStream } from './useConsoleStream';

class FakeSource extends EventTarget {
  static last: FakeSource;
  onmessage?: (e: MessageEvent) => void;
  onerror?: () => void;
  close = vi.fn();
  constructor() {
    super();
    FakeSource.last = this;
  }
}

beforeEach(() => {
  vi.stubGlobal('EventSource', FakeSource);
});

describe('useConsoleStream', () => {
  const connect = () => {
    const hook = renderHook(() => useConsoleStream());
    act(() => {
      FakeSource.last.dispatchEvent(new MessageEvent('token', { data: 'tok' }));
      FakeSource.last.onmessage?.(new MessageEvent('message', { data: JSON.stringify(fixture) }));
    });
    return hook;
  };

  it('keeps the last snapshot while the server is away', () => {
    const { result, unmount } = connect();
    expect(result.current.connected).toBe(true);
    act(() => FakeSource.last.onerror?.());
    expect(result.current.connected).toBe(false);
    expect(result.current.snapshot?.nodes).toHaveLength(fixture.nodes.length);
    unmount();
    expect(FakeSource.last.close).toHaveBeenCalled();
  });

  it('sends with the token, and turns every failure into a readable error', async () => {
    const { result } = connect();
    const request = vi.fn().mockResolvedValueOnce(Response.json({ record: { id: 'r1' } }, { status: 201 }));
    vi.stubGlobal('fetch', request);
    await expect(result.current.send({ type: 'message', text: 'hi' })).resolves.toEqual({ id: 'r1' });
    expect(request.mock.calls[0]?.[1].headers['x-jarvis-token']).toBe('tok');
    request.mockResolvedValueOnce(Response.json({ error: 'that agent is no longer shown' }, { status: 400 }));
    await expect(result.current.send({ type: 'message', text: 'hi' })).rejects.toThrow('no longer shown');
    request.mockRejectedValueOnce(new TypeError('x'));
    await expect(result.current.send({ type: 'message', text: 'hi' })).rejects.toThrow('not running');
  });
});

describe('summary', () => {
  it('counts who needs you, and takes the open total from the branches', () => {
    const item = { kind: 'item', label: 'x', status: 'waiting', dimmed: false, itemId: 'A1' } as const;
    const branch = { kind: 'product', label: 'p', status: 'none', dimmed: false } as const;
    const nodes = [
      { ...branch, id: 'p', parentId: 'hub', meta: { count: 3 } },
      { ...branch, kind: 'unblocks' as const, id: 'r', parentId: 'hub', meta: { count: 2 } },
      { ...item, id: 'i', parentId: 'p' },
    ];
    expect(summarise({ ...fixture, nodes })).toEqual({ working: 0, needsYou: 1, open: 5 });
  });

  it('says how long ago', () => {
    const at = '2030-01-01T00:00:00Z';
    const after = (minutes: number) => ago(at, Date.parse(at) + minutes * 60_000);
    expect([0, 5, 90, 4000].map(after)).toEqual(['just now', '5 min ago', '1 h ago', '2 days ago']);
  });
});
