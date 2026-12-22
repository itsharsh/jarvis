import mark from '../logo.svg?raw';

/** The mark, beside the name that says it. Its node goes round while something works. */
export const Logo = ({ live }: { live: boolean }) => (
  // Our own file, put in the page by the build.
  <span className="logo" aria-hidden="true" data-live={live || undefined} dangerouslySetInnerHTML={{ __html: mark }} />
);
