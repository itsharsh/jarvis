import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNaturalVoice } from './hooks/useNaturalVoice';
import { TalkBar, TO_STOP } from './TalkBar';
import { INTERRUPTED, type TalkState } from './voice/talk';

const bar = (state: TalkState, natural?: { on: boolean; set: (on: boolean) => void }) => (
  <TalkBar state={state} words="" reply="" other="" notice="Note" natural={natural} />
);
const box = () => screen.queryByRole('checkbox', { name: 'Natural voice' });

describe('the notice', () => {
  it('is outside the part that is cut off when a reply is long', () => {
    const { container } = render(
      <TalkBar state="hearing" words="Words" reply="Long reply" other="Another" notice="Note" />,
    );
    const cut = container.querySelector('.talk__text');
    expect(cut?.textContent).toBe('You: WordsJarvis: Long replyNew from Jarvis: Another');
    expect(cut?.contains(screen.getByText('Note'))).toBe(false);
  });

  it('says where the whole reply is', () => {
    expect(INTERRUPTED).toContain('The whole reply is in Conversation.');
  });
});

describe('how to stop Jarvis by speaking', () => {
  it('is said while it works, with what it costs', () => {
    const speaking = (stoppable: boolean) => (
      <TalkBar state="speaking" words="" reply="" other="" notice="" stoppable={stoppable} />
    );
    const { rerender } = render(speaking(true));
    expect(screen.getByText(`Jarvis is speaking. ${TO_STOP}`)).toBeTruthy();
    expect(TO_STOP).toMatch(/does not hear what you say over it/);
    rerender(speaking(false));
    expect(screen.getByText('Jarvis is speaking')).toBeTruthy();
  });
});

describe('the choice of voice', () => {
  it('is offered during a conversation, only when there is a natural voice, and works by keyboard', async () => {
    const set = vi.fn();
    const { rerender } = render(bar('listening'));
    expect(box()).toBeNull();
    rerender(bar('off', { on: true, set }));
    expect(box()).toBeNull();
    rerender(bar('speaking', { on: true, set }));
    expect(box()).toHaveProperty('checked', true);
    await userEvent.tab();
    expect(document.activeElement).toBe(box());
    await userEvent.keyboard(' ');
    expect(set).toHaveBeenCalledWith(false);
  });
});

describe('useNaturalVoice', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('is there once its files are, on unless turned off, and remembered', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ natural: true })),
    );
    const { result } = renderHook(() => useNaturalVoice());
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current?.on).toBe(true));
    expect(fetch).toHaveBeenCalledWith('/voice');
    act(() => result.current?.set(false));
    expect(result.current?.on).toBe(false);
    const again = renderHook(() => useNaturalVoice());
    await waitFor(() => expect(again.result.current?.on).toBe(false));
  });

  it('is not there when the files are missing or the server does not know it', async () => {
    for (const answer of [
      async () => Response.json({ natural: false }),
      async () => new Response('', { status: 404 }),
      async () => Promise.reject(new TypeError('away')),
    ]) {
      vi.stubGlobal('fetch', vi.fn(answer));
      const { result } = renderHook(() => useNaturalVoice());
      await act(async () => {
        await new Promise((r) => setTimeout(r));
      });
      expect(result.current).toBeUndefined();
    }
  });
});
