/** Line icons on a 24 px grid, in the text's own colour. The control around one carries its name. */
const PATHS = {
  open: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  later: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9.5 15h5',
  cost: 'M12 3v18M16.5 7.5C16 6 14.3 5.5 12 5.5c-2.5 0-4.5 1-4.5 3.2 0 4.6 9.5 2 9.5 6.6 0 2.2-2 3.2-5 3.2-2.7 0-4.5-.8-5-2.5',
  board: 'M12 7.5V12l3 2M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z',
  retry: 'M20 12a8 8 0 1 1-2.5-5.8M20 3.5v4.5h-4.5',
  unread: 'M13.5 3H6v18h12V7.5zM13.5 3v4.5H18M9.5 12l5 5M14.5 12l-5 5',
  mic: 'M12 3.5a3 3 0 0 0-3 3V11a3 3 0 0 0 6 0V6.5a3 3 0 0 0-3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21',
  micOff:
    'M15 10V6.5a3 3 0 0 0-5.8-1M9 9v2a3 3 0 0 0 4.5 2.6M5.5 11a6.5 6.5 0 0 0 10.5 5M18.5 11a6.5 6.5 0 0 1-.6 2.7M12 17.5V21M4 4l16 16',
  background: 'M3.5 5h17v14h-17zM7.5 9.5l3 2.5-3 2.5M12.5 15h4',
  conversation: 'M4 5h16v11h-8.5L7 20v-4H4z',
  deck: 'M7 8h13v12H7zM4 16V4h12M10.5 14l2 2 4-4',
  back: 'M19 12H5M11 6l-6 6 6 6',
  home: 'M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5.5h4V20',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  reset: 'M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5M12 12h.01',
  tree: 'M4 5h6M8 12h6M8 19h6M5.5 5v14H8M5.5 12H8M18 12h2M18 19h2',
};

export type IconName = keyof typeof PATHS;

export const Icon = ({ name }: { name: IconName }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);
