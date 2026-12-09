import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Comment, CommentQuote, ShoutSummary } from '../types';
import { useAuth } from './AuthContext';
import { useIgnoredUsers } from './IgnoredUsersContext';
import { useSSE } from '../hooks/useSSE';
import { hasAttachment, previewText } from '../utils/commentFeedPreview';

/** Newest N comments, no pagination. Also the hydrate page size. */
export const COMMENT_FEED_BUFFER_MAX = 100;
export const COMMENT_FEED_HYDRATE_MIN_INTERVAL_MS = 60_000;
export const COMMENT_FEED_MOBILE_MQ = '(max-width: 767px)';
export const COMMENT_FEED_SIDEBAR_WIDTH_PX = 340;
/** The row sizes in CommentFeedPanel are authored at this fraction of the main feed's type scale. */
const COMMENT_FEED_AUTHORED_SCALE = 0.75;
/** Rendered scale relative to the main feed: equal on mobile, 20% smaller beside it on desktop. */
const COMMENT_FEED_MOBILE_SCALE = 1;
const COMMENT_FEED_DESKTOP_SCALE = 0.8;
export const COMMENT_FEED_MOBILE_ZOOM = COMMENT_FEED_MOBILE_SCALE / COMMENT_FEED_AUTHORED_SCALE;
export const COMMENT_FEED_DESKTOP_ZOOM = COMMENT_FEED_DESKTOP_SCALE / COMMENT_FEED_AUTHORED_SCALE;
/** Desktop sidebar preference (UI state, not auth) — survives refresh and sign-out. */
export const COMMENT_FEED_PANEL_OPEN_KEY = 'commentFeedPanelOpen';

// Own comments and comments on own shouts already reach the user as notifications.
const HYDRATE_URL = `/api/v1/comments?limit=${COMMENT_FEED_BUFFER_MAX}&excludeMine=true&excludeMyShouts=true`;

const DELETED_QUOTE: CommentQuote = { text: 'Комментарий удалён', deleted: true, author: null };

export function isCommentFeedMobileLayout(): boolean {
  try {
    return window.matchMedia(COMMENT_FEED_MOBILE_MQ).matches;
  } catch {
    return false;
  }
}

// The mobile overlay always starts closed and never reads or writes the desktop preference.
function readPersistedPanelOpen(): boolean {
  if (typeof window === 'undefined' || isCommentFeedMobileLayout()) return false;
  try {
    return localStorage.getItem(COMMENT_FEED_PANEL_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function writePersistedPanelOpen(open: boolean): void {
  if (isCommentFeedMobileLayout()) return;
  try {
    if (open) localStorage.setItem(COMMENT_FEED_PANEL_OPEN_KEY, '1');
    else localStorage.removeItem(COMMENT_FEED_PANEL_OPEN_KEY);
  } catch {
    // ignore quota / privacy mode
  }
}

export type CommentFeedItem = {
  id: string;
  shoutId: string;
  shoutUserId: string;
  userId: string;
  name: string;
  avatar: string;
  content: string;
  timestamp: string;
  hasMedia: boolean;
  shoutTag: ShoutSummary['visibilityTag'];
  shoutPreview: string;
  shoutHasMedia: boolean;
  replyToId: string | null;
  quote: CommentQuote | null;
};

type CommentFeedContextType = {
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  togglePanel: () => void;
  items: CommentFeedItem[];
  hasUnseen: boolean;
  stickToTop: boolean;
  setStickToTop: (v: boolean) => void;
  revealedIgnoredIds: Set<string>;
  revealIgnored: (commentId: string) => void;
  isSoftHidden: (item: CommentFeedItem) => boolean;
  hydrateFromFeed: (opts?: { force?: boolean }) => Promise<void>;
};

const CommentFeedContext = createContext<CommentFeedContextType | undefined>(undefined);

function newestFirst(items: CommentFeedItem[]): CommentFeedItem[] {
  return items
    .slice()
    .sort((a, b) => {
      const tb = Date.parse(b.timestamp) || 0;
      const ta = Date.parse(a.timestamp) || 0;
      if (tb !== ta) return tb - ta;
      return b.id.localeCompare(a.id);
    })
    .slice(0, COMMENT_FEED_BUFFER_MAX);
}

function itemFromComment(comment: Comment, shout: ShoutSummary): CommentFeedItem | null {
  const id = String(comment.id || '');
  const shoutId = String(shout.id || comment.shoutId || '');
  if (!id || !shoutId) return null;
  const replyToId = comment.replyToId ? String(comment.replyToId) : null;
  return {
    id,
    shoutId,
    shoutUserId: String(shout.userId || ''),
    userId: String(comment.user?.id || ''),
    name: String(comment.user?.name || '…'),
    avatar: String(comment.user?.avatar || ''),
    content: String(comment.content || ''),
    timestamp: String(comment.timestamp || new Date().toISOString()),
    hasMedia: hasAttachment(comment.media, comment.gallery),
    shoutTag: shout.visibilityTag || '',
    shoutPreview: previewText(String(shout.content || '')),
    shoutHasMedia: Boolean(shout.hasMedia),
    replyToId,
    quote: replyToId && comment.quote ? comment.quote : null,
  };
}

function asObject<T>(value: unknown): T | null {
  return value && typeof value === 'object' ? (value as T) : null;
}

export function CommentFeedProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const { isIgnored, ignoredUserIds } = useIgnoredUsers();

  // The stored preference outlives the session; the panel itself only exists for a signed-in user.
  const [panelWanted, setPanelWanted] = useState(() => readPersistedPanelOpen());
  const panelOpen = panelWanted && Boolean(user);
  const [items, setItems] = useState<CommentFeedItem[]>([]);
  const [hasUnseen, setHasUnseen] = useState(false);
  const [stickToTop, setStickToTop] = useState(true);
  const [revealedIgnoredIds, setRevealedIgnoredIds] = useState<Set<string>>(() => new Set());

  const lastHydrateAtRef = useRef(0);
  const hydrateInflightRef = useRef<Promise<void> | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const panelOpenRef = useRef(panelOpen);
  panelOpenRef.current = panelOpen;
  const userIdRef = useRef<string | null>(null);
  userIdRef.current = user?.id ?? null;
  const prevIgnoredRef = useRef<string[]>([]);
  const isIgnoredRef = useRef(isIgnored);
  isIgnoredRef.current = isIgnored;

  const setPanelOpen = useCallback((open: boolean) => {
    setPanelWanted(open);
    writePersistedPanelOpen(open);
    if (open) {
      setHasUnseen(false);
      setStickToTop(true);
    }
  }, []);

  const togglePanel = useCallback(() => {
    setPanelOpen(!panelOpenRef.current);
  }, [setPanelOpen]);

  useEffect(() => {
    document.documentElement.classList.toggle('comment-feed-open', panelOpen);
    return () => {
      document.documentElement.classList.remove('comment-feed-open');
    };
  }, [panelOpen]);

  // Clear reveals when users newly enter the ignore list.
  useEffect(() => {
    const prev = new Set(prevIgnoredRef.current);
    const newly: string[] = [];
    for (const id of ignoredUserIds) {
      if (!prev.has(id)) newly.push(id);
    }
    prevIgnoredRef.current = ignoredUserIds;
    if (!newly.length) return;
    const newlySet = new Set(newly);
    setRevealedIgnoredIds((revealed) => {
      const next = new Set(revealed);
      for (const item of itemsRef.current) {
        if (newlySet.has(item.userId)) next.delete(item.id);
      }
      return next;
    });
  }, [ignoredUserIds]);

  const isSoftHidden = useCallback(
    (item: CommentFeedItem) => {
      if (!item.userId || !isIgnored(item.userId)) return false;
      return !revealedIgnoredIds.has(item.id);
    },
    [isIgnored, revealedIgnoredIds],
  );

  const revealIgnored = useCallback((commentId: string) => {
    setRevealedIgnoredIds((prev) => {
      const next = new Set(prev);
      next.add(commentId);
      return next;
    });
  }, []);

  const hydrateFromFeed = useCallback(async (opts: { force?: boolean } = {}): Promise<void> => {
    const viewerId = user?.id;
    if (!viewerId) return;
    const force = Boolean(opts.force);
    if (!force && Date.now() - lastHydrateAtRef.current < COMMENT_FEED_HYDRATE_MIN_INTERVAL_MS) {
      return;
    }

    if (hydrateInflightRef.current) {
      await hydrateInflightRef.current;
      if (!force) return;
    }

    const run = (async (): Promise<void> => {
      const res = await fetch(HYDRATE_URL, { credentials: 'include' });
      if (!res.ok) return;
      lastHydrateAtRef.current = Date.now();
      const data = await res.json();
      // The listing was filtered for this viewer; it is wrong for anyone who signed in meanwhile.
      if (userIdRef.current !== viewerId) return;

      const fetched: CommentFeedItem[] = [];
      for (const raw of Array.isArray(data?.comments) ? data.comments : []) {
        const shout = asObject<ShoutSummary>(raw?.shout);
        const item = shout ? itemFromComment(raw as Comment, shout) : null;
        if (item) fetched.push(item);
      }

      // Upsert only: rows that arrived over SSE during the fetch must survive,
      // and removal stays exclusive to the delete events.
      setItems((prev) => {
        const byId = new Map(prev.map((item) => [item.id, item]));
        for (const item of fetched) byId.set(item.id, item);
        return newestFirst([...byId.values()]);
      });
    })()
      .catch((error) => {
        console.error('[comment-feed] hydrate failed', error);
      })
      .finally(() => {
        hydrateInflightRef.current = null;
      });

    hydrateInflightRef.current = run;
    await run;
  }, [user?.id]);

  // Cold hydrate on sign-in; drop the buffer on a real sign-out.
  // Skipped while auth is loading — a refresh briefly has user=null.
  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setItems([]);
      setHasUnseen(false);
      lastHydrateAtRef.current = 0;
      // The desktop sidebar comes back with the next sign-in; the mobile overlay must not.
      if (isCommentFeedMobileLayout()) setPanelWanted(false);
      return;
    }
    hydrateFromFeed({ force: true });
  }, [user?.id, authLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hydrate when opening the panel (throttled).
  useEffect(() => {
    if (!panelOpen) return;
    hydrateFromFeed();
  }, [panelOpen, hydrateFromFeed]);

  const onNewComment = useCallback((data: Record<string, unknown>) => {
    const viewerId = userIdRef.current;
    const comment = asObject<Comment>(data.comment);
    const shout = asObject<ShoutSummary>(data.shout);
    if (!viewerId || !comment || !shout) return;
    if (shout.isDeleted || shout.userId === viewerId || comment.user?.id === viewerId) return;

    const item = itemFromComment(comment, shout);
    if (!item || itemsRef.current.some((x) => x.id === item.id)) return;

    setItems((prev) => newestFirst([item, ...prev]));
    // The panel never renders these rows, so they must not light the toggle either.
    const hiddenInOwnShout =
      item.userId !== '' && item.userId === item.shoutUserId && isIgnoredRef.current(item.userId);
    if (!panelOpenRef.current && !hiddenInOwnShout) setHasUnseen(true);
  }, []);

  const onEditComment = useCallback((data: Record<string, unknown>) => {
    const commentId = String(data.commentId || '');
    const content = typeof data.content === 'string' ? data.content : null;
    if (!commentId || content == null) return;
    const quote = asObject<CommentQuote>(data.quote);
    setItems((prev) =>
      prev.map((item) => {
        if (item.id === commentId) return { ...item, content };
        if (quote && item.replyToId === commentId) return { ...item, quote };
        return item;
      }),
    );
  }, []);

  const onDeleteComment = useCallback((data: Record<string, unknown>) => {
    const commentId = String(data.commentId || '');
    if (!commentId) return;
    setItems((prev) =>
      prev
        .filter((item) => item.id !== commentId)
        .map((item) => (item.replyToId === commentId ? { ...item, quote: DELETED_QUOTE } : item)),
    );
  }, []);

  const onEditShout = useCallback((data: Record<string, unknown>) => {
    const shoutId = String(data.shoutId || '');
    if (!shoutId || typeof data.content !== 'string') return;
    const shoutPreview = previewText(data.content);
    setItems((prev) =>
      prev.map((item) => (item.shoutId === shoutId ? { ...item, shoutPreview } : item)),
    );
  }, []);

  const onDeleteShout = useCallback((data: Record<string, unknown>) => {
    const shoutId = String(data.shoutId || '');
    if (!shoutId) return;
    setItems((prev) => prev.filter((item) => item.shoutId !== shoutId));
  }, []);

  const sseListeners = useMemo(
    () => ({
      new_comment: onNewComment,
      edit_comment: onEditComment,
      delete_comment: onDeleteComment,
      edit_shout: onEditShout,
      // A shout deleted with no comments is announced as remove_shout instead.
      delete_shout: onDeleteShout,
      remove_shout: onDeleteShout,
    }),
    [onNewComment, onEditComment, onDeleteComment, onEditShout, onDeleteShout],
  );

  useSSE(sseListeners);

  // Events missed while the tab was hidden or offline are recovered by a throttled rehydrate.
  useEffect(() => {
    const resume = () => {
      if (!document.hidden) hydrateFromFeed();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [hydrateFromFeed]);

  const value = useMemo<CommentFeedContextType>(
    () => ({
      panelOpen,
      setPanelOpen,
      togglePanel,
      items,
      hasUnseen,
      stickToTop,
      setStickToTop,
      revealedIgnoredIds,
      revealIgnored,
      isSoftHidden,
      hydrateFromFeed,
    }),
    [
      panelOpen,
      setPanelOpen,
      togglePanel,
      items,
      hasUnseen,
      stickToTop,
      revealedIgnoredIds,
      revealIgnored,
      isSoftHidden,
      hydrateFromFeed,
    ],
  );

  return (
    <CommentFeedContext.Provider value={value}>{children}</CommentFeedContext.Provider>
  );
}

export function useCommentFeed(): CommentFeedContextType {
  const ctx = useContext(CommentFeedContext);
  if (!ctx) throw new Error('useCommentFeed must be used within <CommentFeedProvider>');
  return ctx;
}

/**
 * True while the full-screen mobile overlay covers the page. Lets page-level code (the main
 * feed's scroll bookkeeping) stay out of the feed's way without requiring the provider.
 */
export function useCommentFeedOverlayOpen(): boolean {
  const ctx = useContext(CommentFeedContext);
  return Boolean(ctx?.panelOpen) && isCommentFeedMobileLayout();
}
