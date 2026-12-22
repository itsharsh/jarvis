/** Who made this, under every page. */
export function Credit() {
  return (
    <footer className="credit">
      <Developer />
    </footer>
  );
}

export function Developer() {
  return (
    <span>
      Developed by{' '}
      <a href="https://itsharsh.com" target="_blank" rel="noreferrer">
        itsharsh
      </a>
    </span>
  );
}
