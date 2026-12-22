import type { ReactNode } from 'react';
import '../theme/panels.css';

interface Props {
  kind: 'loading' | 'empty' | 'error';
  title: string;
  /** What to do next. */
  detail?: string;
  action?: ReactNode;
}

/** A whole-area message for when there is no map to show. */
export function PageState({ kind, title, detail, action }: Props) {
  const lamp = { loading: 'lamp--live', empty: 'lamp--idle', error: 'lamp--failed' }[kind];
  return (
    <div className="page-state" role={kind === 'error' ? 'alert' : 'status'}>
      <p className={`lamp ${lamp}`}>{title}</p>
      {detail && <p className="dim small">{detail}</p>}
      {action}
    </div>
  );
}
