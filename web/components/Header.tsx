import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { navigateTo } from '../hooks/useRoute';
import { useScrollLock } from '../hooks/useScrollLock';
import NotificationDropdown from './NotificationDropdown';
import SearchDropdown from './SearchDropdown';
import CommentFeedToggle from './CommentFeedToggle';
import EventShortcut from './EventShortcut';

/** Breathing room kept between the full logo and the header actions before it collapses. */
const LOGO_GAP_PX = 12;

const Header: React.FC = () => {
  const { user, openModal, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => { if (!user) setSearchOpen(false); }, [user]);

  useScrollLock(confirmLogout);

  const rowRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const fullLogoRef = useRef<HTMLSpanElement>(null);
  const [compactLogo, setCompactLogo] = useState(false);

  // The actions' width varies (guest vs user, the seasonal event shortcut), so the
  // logo collapses on measured fit rather than a fixed breakpoint. The full word stays
  // rendered (out of flow when compact) so its width can always be measured; collapsing
  // never changes the actions' width, so this cannot oscillate.
  useLayoutEffect(() => {
    const row = rowRef.current, actions = actionsRef.current, full = fullLogoRef.current;
    if (!row || !actions || !full) return;
    const measure = () => {
      const style = getComputedStyle(row);
      const inner = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setCompactLogo(full.offsetWidth + LOGO_GAP_PX > inner - actions.offsetWidth);
    };
    const observer = new ResizeObserver(measure);
    [row, actions, full].forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  const handleLogoClick = (e: React.MouseEvent) => {
    e.preventDefault();
    const path = window.location.pathname;
    if (path === '/') {
      window.location.reload();
    } else {
      navigateTo('/');
    }
  };

  return (
    <>
    <header className="bg-th-page h-[52px] border-b border-th-border-2 sticky top-0 z-50 flex items-center justify-center transition-colors">
      <div ref={rowRef} className="w-full max-w-[1100px] px-4 flex items-center">
        {/* Logo — removed from layout on narrow screens while search is open */}
        <a href="/" onClick={handleLogoClick} aria-label="ВОПЛИ" className={`relative shrink-0 items-center ${searchOpen ? 'hidden sm:flex' : 'flex'}`}>
          <span
            ref={fullLogoRef}
            aria-hidden="true"
            className={`text-th-text font-bold text-2xl tracking-tighter whitespace-nowrap${compactLogo ? ' absolute invisible pointer-events-none' : ''}`}
          >
            ВОПЛИ
          </span>
          {compactLogo && (
            <span aria-hidden="true" className="text-th-text font-bold text-2xl tracking-tighter">В</span>
          )}
        </a>

        <div ref={actionsRef} className={`flex items-center gap-4 sm:ml-auto sm:flex-none${searchOpen ? ' flex-1' : ' ml-auto'}`}>
          <div className="flex items-center gap-2 text-th-text-3">
            {/* Search */}
            {user && <SearchDropdown onFocusChange={setSearchOpen} />}

            {/* Live comments feed */}
            {user && <CommentFeedToggle />}

            {/* Event shortcut — immediately before the bell */}
            {user && <EventShortcut />}

            {/* Notifications */}
            {user && <NotificationDropdown />}

            {/* Theme toggle — only for guests; logged-in users access it via avatar menu */}
            {!user && (
              <button onClick={toggle} className="p-2 hover:text-th-text transition-colors" title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}>
                {theme === 'dark' ? (
                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" clipRule="evenodd" d="M8.99997 1C8.99997 1.55228 9.44768 2 9.99997 2C10.5523 2 11 1.55228 11 1C11 0.447715 10.5523 0 9.99997 0C9.44768 0 8.99997 0.447715 8.99997 1ZM2.92894 4.34312C3.31946 4.73365 3.95263 4.73365 4.34315 4.34312C4.73368 3.9526 4.73368 3.31943 4.34315 2.92891C3.95263 2.53838 3.31946 2.53838 2.92894 2.92891C2.53842 3.31943 2.53842 3.9526 2.92894 4.34312ZM10 6.5C8.067 6.5 6.5 8.067 6.5 10C6.5 11.933 8.067 13.5 10 13.5C11.933 13.5 13.5 11.933 13.5 10C13.5 8.067 11.933 6.5 10 6.5ZM4.5 10C4.5 6.96243 6.96243 4.5 10 4.5C13.0376 4.5 15.5 6.96243 15.5 10C15.5 13.0376 13.0376 15.5 10 15.5C6.96243 15.5 4.5 13.0376 4.5 10ZM20 10C20 10.5523 19.5523 11 19 11C18.4477 11 18 10.5523 18 10C18 9.44771 18.4477 9 19 9C19.5523 9 20 9.44771 20 10ZM1 11C1.55228 11 2 10.5523 2 10C2 9.44771 1.55228 9 1 9C0.447715 9 0 9.44771 0 10C0 10.5523 0.447715 11 1 11ZM17.0711 17.071C16.6805 17.4616 16.0474 17.4616 15.6568 17.071C15.2663 16.6805 15.2663 16.0473 15.6568 15.6568C16.0474 15.2663 16.6805 15.2663 17.0711 15.6568C17.4616 16.0473 17.4616 16.6805 17.0711 17.071ZM9.99997 20C9.44768 20 8.99997 19.5523 8.99997 19C8.99997 18.4477 9.44768 18 9.99997 18C10.5523 18 11 18.4477 11 19C11 19.5523 10.5523 20 9.99997 20ZM2.92891 17.0711C2.53839 16.6806 2.53839 16.0474 2.92891 15.6569C3.31944 15.2664 3.9526 15.2664 4.34312 15.6569C4.73365 16.0474 4.73365 16.6806 4.34312 17.0711C3.9526 17.4616 3.31944 17.4616 2.92891 17.0711ZM15.657 2.92888C15.2665 3.3194 15.2665 3.95257 15.657 4.34309C16.0475 4.73362 16.6807 4.73362 17.0712 4.34309C17.4617 3.95257 17.4617 3.3194 17.0712 2.92888C16.6807 2.53836 16.0475 2.53835 15.657 2.92888Z"></path>
                  </svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
                    <path d="M17.293 13.293A8 8 0 016.707 2.707a8.001 8.001 0 1010.586 10.586z" />
                  </svg>
                )}
              </button>
            )}

            {/* User section */}
            {user ? (
              <div className="flex items-center gap-3 pl-2 border-l border-th-border ml-2">
                <a href={`/profile/${user.id}`} title="Мой профиль" className="hover:ring-2 hover:ring-th-border rounded-full transition-all">
                  <img src={user.avatar} alt={user.name} className="w-8 h-8 rounded-full bg-th-input" />
                </a>
                <button
                  onClick={() => setConfirmLogout(true)}
                  className="text-xs font-bold text-th-text-3 hover:text-th-text transition-colors"
                >
                  ВЫЙТИ
                </button>
              </div>
            ) : (
              <button
                onClick={openModal}
                className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-th-border hover:border-th-text-3 text-sm transition-all"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
                </svg>
                <span>Войти</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </header>

    {confirmLogout && (
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm"
        style={{ touchAction: 'none', maxHeight: '100dvh' }}
        onClick={() => setConfirmLogout(false)}
        role="dialog"
        aria-modal="true"
      >
        <div
          className="bg-th-card border border-th-border rounded-t-xl sm:rounded-xl p-5 w-full sm:max-w-sm sm:mx-4 shadow-2xl"
          style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="text-th-text font-medium mb-2">Выйти из аккаунта?</div>
          <div className="text-th-text-3 text-sm mb-4">Вы уверены, что хотите выйти?</div>
          <div className="flex gap-3 justify-end">
            <button
              onClick={() => setConfirmLogout(false)}
              className="px-4 py-2 text-sm text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-neutral-100 border border-neutral-300 dark:border-neutral-600 hover:border-neutral-400 dark:hover:border-neutral-500 bg-neutral-50 dark:bg-neutral-800 rounded-lg transition-colors"
            >
              Отмена
            </button>
            <button
              onClick={() => { setConfirmLogout(false); logout(); }}
              className="px-4 py-2 text-sm font-medium bg-neutral-800 dark:bg-neutral-200 text-white dark:text-neutral-900 hover:bg-neutral-700 dark:hover:bg-neutral-300 border border-neutral-800 dark:border-neutral-200 rounded-lg transition-colors"
            >
              Выйти
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
};

export default Header;
