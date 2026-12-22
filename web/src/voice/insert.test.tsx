import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMic } from '../hooks/useMic';
import { MicButton } from '../MicButton';
import { Composer } from '../panels/Composer';
import { drafts, resetStore } from '../panels/store';
import { createInsert, follow } from './insert';
import { createMic, type MicOptions } from './mic';

vi.mock('./mic', () => ({ createMic: vi.fn(), postDictation: () => vi.fn() }));

const box = (value: string, caret = value.length) => {
  const state = { value, caret };
  const commit = vi.fn();
  const insert = createInsert(
    {
      get: () => state.value,
      caret: () => state.caret,
      set: (v, c) => Object.assign(state, { value: v, caret: c }),
    },
    commit,
  );
  const type = (next: string, at = next.length) => {
    Object.assign(state, { value: next, caret: at });
    insert.edited();
  };
  return { state, insert, type, commit };
};

describe('writing into a box', () => {
  it('goes in at the cursor, replaces only its own words and can be taken out again', () => {
    const { state, insert } = box('Fix before Friday', 3);
    insert.write('the tess');
    insert.write('the tests');
    expect(state).toEqual({ value: 'Fix the tests before Friday', caret: 13 });
    insert.discard();
    expect(state).toEqual({ value: 'Fix before Friday', caret: 3 });
  });

  it('keeps what is typed around it while it changes', () => {
    const { state, insert, type, commit } = box('');
    insert.write('one');
    type('one more', 8);
    insert.write('one two');
    expect(state).toEqual({ value: 'one two more', caret: 12 });
    type('So one two more', 3);
    insert.write('one two three');
    expect(state).toEqual({ value: 'So one two three more', caret: 3 });
    expect(commit).not.toHaveBeenCalled();
  });

  it('leaves edited words to the person and goes on after their cursor', () => {
    const { state, insert, type, commit } = box('Note:');
    insert.write('the bild', 9);
    type('Note: the build', 15);
    expect(commit).toHaveBeenCalledWith(9);
    insert.write('failed');
    expect(state.value).toBe('Note: the build failed');
    insert.discard();
    expect(state.value).toBe('Note: the build');
  });

  it('finds an edit beside repeated characters', () => {
    expect(follow('a aaa', 'aa aaa', { start: 1, end: 5 })).toEqual({ start: 2, end: 6 });
    expect(follow('hello', 'helXo', { start: 0, end: 5 })).toBeNull();
  });
});

describe('dictating into a text box', () => {
  let options: MicOptions;
  let state = 'idle';
  const commit = vi.fn();
  beforeEach(() => {
    state = 'idle';
    resetStore();
    localStorage.clear();
    vi.mocked(createMic).mockImplementation((given) => {
      options = given;
      return {
        get state() {
          return state as never;
        },
        start: vi.fn(),
        stop: vi.fn(),
        cancel: vi.fn(),
        toggle: async () => {},
        commit,
      };
    });
  });

  const Page = () => {
    const mic = useMic('tok');
    return (
      <Composer draftKey="k" label="Message" submitLabel="Send" onSubmit={() => {}} mic={<MicButton {...mic} />} />
    );
  };
  const textbox = () => screen.getByRole<HTMLTextAreaElement>('textbox');
  const say = (text: string) => act(() => options.live?.()?.onText(text, 1));
  const end = (update: object) => act(() => options.onState?.(update as never));

  it('writes at the cursor, holds Send until it is done and drops only its own words on Escape', async () => {
    render(<Page />);
    await userEvent.type(textbox(), 'Please  today');
    textbox().setSelectionRange(7, 7);
    fireEvent.select(textbox());
    await userEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    say('check');
    expect(textbox().value).toBe('Please check today');
    expect(textbox().selectionEnd).toBe(12);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
    end({ state: 'idle' });
    expect(textbox().value).toBe('Please  today');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false);
  });

  it('replaces the guess with the final words', async () => {
    render(<Page />);
    await userEvent.click(textbox());
    await userEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    say('chek the bill');
    end({ state: 'idle', text: 'check the build' });
    expect(textbox().value).toBe('check the build');
  });

  it('remembers "Write as I speak", which is on unless turned off', async () => {
    const { result } = renderHook(() => useMic('tok'));
    expect(result.current.live).toBe(true);
    act(() => result.current.setLive(false));
    expect(renderHook(() => useMic('tok')).result.current.live).toBe(false);
    drafts.setActive('k');
    act(() => result.current.toggle());
    expect(options.live?.()).toBeNull();
  });
});
