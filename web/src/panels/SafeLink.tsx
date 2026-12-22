import type { ReactNode } from 'react';

function isHttps(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/** A link for https addresses; anything else stays plain text. */
export function SafeLink({ url, children }: { url: string; children: ReactNode }) {
  if (!isHttps(url)) return <span>{children}</span>;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}
