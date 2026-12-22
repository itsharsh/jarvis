import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { BackgroundWork } from '../../../shared/types';
import { Header } from '../Header';
import { BackgroundDialog } from './BackgroundDialog';
import { snapshot } from './testKit';

const at = new Date(Date.now() - 5 * 60_000).toISOString();
const work: BackgroundWork[] = [
  { id: 'p', kind: 'session', label: 'Gate checker', about: 'Checks every gate', status: 'stopped', lastActivity: at },
  {
    id: 'b',
    kind: 'shell',
    label: 'Serve the map',
    status: 'running',
    startedAt: at,
    startedBy: 'Helper, in Gardening',
  },
];

function Page({ background = work }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Header
        snapshot={snapshot({ background })}
        connected
        voice={{ state: 'off' }}
        open={null}
        onConversation={() => {}}
        onHidden={() => {}}
        onNeeds={() => {}}
        onBackground={() => setOpen(true)}
        refresh={() => Promise.resolve('fresh')}
      />
      {open && <BackgroundDialog work={background} onClose={() => setOpen(false)} />}
    </>
  );
}
const button = () => screen.getByRole('button', { name: /^Background/ });

// jsdom has no modal dialogs. The browser's own focus handling is checked in a real browser, not here.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

describe('background work', () => {
  it('is a count in the top bar that warns when something stopped or failed', () => {
    const { rerender } = render(<Page />);
    expect(button().getAttribute('aria-label')).toBe('Background 2. 1 stopped');
    expect(button().textContent).toBe('2!1');
    expect(button().dataset.tone).toBe('failed');
    rerender(<Page background={work.slice(1)} />);
    expect(button().getAttribute('aria-label')).toBe('Background 1');
    expect(button().dataset.tone).toBeUndefined();
    rerender(<Page background={[]} />);
    expect(button().getAttribute('aria-label')).toBe('Background 0');
  });

  it('lists each with what it does, its state and who started it, with nothing to press but Close', () => {
    render(<Page />);
    fireEvent.click(button());
    const dialog = screen.getByRole('dialog', { name: 'Running in the background' });
    const [first, second] = within(dialog)
      .getAllByRole('listitem')
      .map((r) => r.textContent);
    expect(first).toMatch(/Gate checker.*Checks every gate.*Stopped.*Not running.*5 min ago/);
    expect(second).toMatch(/Serve the map.*Running.*Command or server.*Not recorded.*Helper, in Gardening/);
    expect(within(dialog).getAllByRole('button')).toHaveLength(1);
  });

  it('closes by its button or a click outside, not by a click inside', () => {
    render(<Page />);
    fireEvent.click(button());
    fireEvent.click(screen.getByText('Gate checker'));
    fireEvent.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(button());
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps Escape from also closing what is behind it', () => {
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    render(<Page />);
    fireEvent.click(button());
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    document.removeEventListener('keydown', behind);
    expect(behind).not.toHaveBeenCalled();
  });
});
