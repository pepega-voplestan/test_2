import React, { useEffect } from 'react';
import Header from './components/Header';
import ShoutFeed, { FEED_SCROLL_STORAGE_KEY } from './components/ShoutFeed';
import ProfilePage, { PROFILE_SCROLL_STORAGE_KEY } from './components/ProfilePage';
import ShoutPage from './components/ShoutPage';
import WheelPage from './components/WheelPage';
import JackpotToast from './components/JackpotToast';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { SSEProvider } from './context/SSEContext';
import { NotificationsProvider } from './context/NotificationsContext';
import { ContentPreferencesProvider } from './context/ContentPreferencesContext';
import { IgnoredUsersProvider } from './context/IgnoredUsersContext';
import { CommentFeedProvider } from './context/CommentFeedContext';
import AuthModal from './components/AuthModal';
import CommentFeedPanel from './components/CommentFeedPanel';
import { useRoute, navigateTo } from './hooks/useRoute';
import WinterBackdrop from './components/WinterBackdrop';

const App: React.FC = () => {
  const route = useRoute();

  // Reset scroll position when navigating between pages — except when
  // returning to the feed, or to a profile page, with a pending
  // scroll-restore (see ShoutFeed's / ProfilePage's own save/restore
  // effects): they position themselves in that case, and resetting here
  // first would fight it.
  const routeKey = route.page === 'profile' ? route.userId : route.page === 'shout' ? route.shoutId : '';
  useEffect(() => {
    const feedPending = route.page === 'feed' && sessionStorage.getItem(FEED_SCROLL_STORAGE_KEY);
    const profilePending = route.page === 'profile' && sessionStorage.getItem(PROFILE_SCROLL_STORAGE_KEY);
    if (feedPending || profilePending) return;
    window.scrollTo(0, 0);
  }, [route.page, routeKey]);

  // Intercept clicks on internal <a> links for SPA navigation
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement).closest('a');
      if (!anchor) return;
      // Skip if modifier keys (new tab), external links, or non-left clicks
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      if (anchor.target === '_blank') return;
      const href = anchor.getAttribute('href');
      if (!href || !href.startsWith('/')) return;
      // Skip API/media paths
      if (href.startsWith('/api') || href.startsWith('/media') || href.startsWith('/admin') || href.startsWith('/workers')) return;
      e.preventDefault();
      navigateTo(href);
    };
    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, []);

  const showBackdrop = route.page === 'feed' || route.page === 'wheel';

  return (
    <ThemeProvider>
      <AuthProvider>
      <SSEProvider>
      <ContentPreferencesProvider>
        <IgnoredUsersProvider>
        <CommentFeedProvider>
        <NotificationsProvider>
          {/* The backdrop sits at z-index -1, under this wrapper; body paints the same page colour. */}
          <div className={`min-h-screen font-sans transition-colors ${showBackdrop ? '' : 'bg-th-page'}`}>
            {showBackdrop && <WinterBackdrop />}
            <Header />

            <main className="flex justify-center max-w-[1200px] mx-auto px-4 pb-20 pt-6 gap-8">
              <div id="main-column" className="w-full max-w-[700px] px-1 py-6 sm:px-0">
                {route.page === 'profile' ? (
                  <ProfilePage userId={route.userId} />
                ) : route.page === 'shout' ? (
                  <ShoutPage shoutId={route.shoutId} focusCommentId={route.commentId} />
                ) : route.page === 'wheel' ? (
                  <WheelPage />
                ) : (
                  <ShoutFeed />
                )}
              </div>
            </main>

            <CommentFeedPanel />
            <AuthModal />
            <JackpotToast />
          </div>
        </NotificationsProvider>
        </CommentFeedProvider>
        </IgnoredUsersProvider>
      </ContentPreferencesProvider>
      </SSEProvider>
      </AuthProvider>
    </ThemeProvider>
  );
};

export default App;
