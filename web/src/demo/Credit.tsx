// The static demo's footer: it also says that everything shown is made up, and where the code is.
import { Developer } from '../Credit';

const CODE_URL = 'https://github.com/itsharsh/jarvis-map';

export function Credit() {
  return (
    <footer className="credit">
      <span>
        Demo, made-up projects ·{' '}
        <a href={CODE_URL} target="_blank" rel="noreferrer">
          code
        </a>
      </span>
      <Developer />
    </footer>
  );
}
