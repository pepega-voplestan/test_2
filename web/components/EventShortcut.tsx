import React from 'react';
import { useAuth } from '../context/AuthContext';

// Hardcoded for the winter event; a server-driven shortcut can come later.
const EVENT_PATH = '/winter-sale-2026';
const EVENT_TITLE = 'Зимняя распродажа';
/** The gift disappears after this moment (end of 10 January, Moscow time). */
export const SHOW_UNTIL = Date.parse('2027-01-10T21:00:00Z');

/** A wrapped present: red box, gold ribbon and bow. Fixed colours, the same in both themes. */
const GiftIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
    <path d="M10 6C8.6 3 5.2 2.4 5.5 4.7 5.7 6 8 6 10 6Z" fill="#F2B705" stroke="#C98F00" strokeWidth="0.6" />
    <path d="M10 6C11.4 3 14.8 2.4 14.5 4.7 14.3 6 12 6 10 6Z" fill="#F2B705" stroke="#C98F00" strokeWidth="0.6" />
    <rect x="3" y="9" width="14" height="9" rx="1" fill="#C8102E" />
    <rect x="2" y="6" width="16" height="3.5" rx="1" fill="#E0283E" />
    <rect x="8.75" y="6" width="2.5" height="12" fill="#F2B705" />
    <rect x="3" y="9" width="14" height="0.8" fill="#000" opacity="0.15" />
  </svg>
);

/** Header shortcut to the winter event, for logged-in users until SHOW_UNTIL. */
const EventShortcut: React.FC = () => {
  const { user } = useAuth();
  if (!user || Date.now() >= SHOW_UNTIL) return null;
  return (
    <a
      // A plain link on purpose: App's global link handler does the in-app navigation and leaves modified clicks to the browser.
      href={EVENT_PATH}
      title={EVENT_TITLE}
      aria-label={EVENT_TITLE}
      className="p-2 inline-flex transition-transform [@media(hover:hover)]:hover:scale-110"
    >
      <GiftIcon />
    </a>
  );
};

export default EventShortcut;
