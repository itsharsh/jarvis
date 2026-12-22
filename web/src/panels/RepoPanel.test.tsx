import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { node } from '../graph/fixtures';
import { RepoPanel } from './RepoPanel';
import { okSend, snapshot } from './testKit';

describe('RepoPanel', () => {
  it('lists what is inside, without finished groups', () => {
    const repo = node('r', 'repo', 'hub', { label: 'web-stand' });
    const inside = [
      node('a', 'agent', 'r', { label: 'Write the tests', status: 'live' }),
      node('done', 'group', 'r', { label: '3 finished', status: 'finished' }),
    ];
    const shot = snapshot({ nodes: [repo, ...inside] });
    const view = render(<RepoPanel node={repo} snapshot={shot} send={okSend()} onSelect={() => {}} />);
    expect(view.container.textContent).toContain('Write the tests');
    expect(view.container.textContent).not.toContain('3 finished');
  });
});
