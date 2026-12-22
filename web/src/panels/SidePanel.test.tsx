import { render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SidePanel } from './SidePanel';
import './testKit';

describe('SidePanel', () => {
  it('takes focus, closes on Escape and gives focus back', async () => {
    const onClose = vi.fn();
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const view = render(
      <SidePanel title="A thing" kind="Item" onClose={onClose}>
        body
      </SidePanel>,
    );
    expect(document.activeElement?.textContent).toBe('A thing');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('gives focus back under StrictMode too', () => {
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const panel = (
      <SidePanel title="A thing" onClose={() => {}}>
        body
      </SidePanel>
    );
    render(panel, { wrapper: StrictMode }).unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('leaves focus alone when another panel has taken it', () => {
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const first = render(
      <SidePanel title="List" onClose={() => {}}>
        rows
      </SidePanel>,
    );
    render(
      <SidePanel title="Detail" onClose={() => {}}>
        body
      </SidePanel>,
    );
    first.unmount();
    expect(document.activeElement?.textContent).toBe('Detail');
    opener.remove();
  });
});
