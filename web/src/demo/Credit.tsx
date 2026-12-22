// The static demo's footer: it also invites the visitor to build their own, says that everything shown is made up, and where the code is.
import { Developer } from '../Credit';
import './credit.css';

const CODE_URL = 'https://github.com/itsharsh/jarvis';
const BUILD_URL = 'https://itsharsh.com/treasure/jarvis';

export function Credit() {
  return (
    <>
      <p className="build">
        <a href={BUILD_URL} target="_blank" rel="noreferrer">
          Want to build yours? Find the instructions here
        </a>
      </p>
      <footer className="credit">
        <span>
          Demo, made-up projects ·{' '}
          <a href={CODE_URL} target="_blank" rel="noreferrer">
            code
          </a>
        </span>
        <Developer />
      </footer>
    </>
  );
}
