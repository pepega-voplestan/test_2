import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Shout, Comment } from '../types';

const QUOTE_MAX_LEN = 150;
function clientSnippet(content: string): string {
  const trimmed = content.replace(/^(@\[[^\]]+:[^\]]+\]\s*)+/, '');
  const masked = (trimmed || content).replace(/\|\|(.+?)\|\|/gs, (_: string, inner: string) => '*'.repeat(inner.replace(/@\[([^\]:]+):[^\]]+\]/g, '@$1').length));
  const stripped = masked.replace(/@\[([^\]:]+):[^\]]+\]/g, '@$1').replace(/\s+/g, ' ').trim();
  return stripped.length > QUOTE_MAX_LEN ? stripped.slice(0, QUOTE_MAX_LEN) + '…' : stripped;
}
import { goBack } from '../hooks/useRoute';
import { useContentPreferences } from '../context/ContentPreferencesContext';
import { useAuth } from '../context/AuthContext';
import { useSSE } from '../hooks/useSSE';
import { useCommentFeedReturn } from '../context/CommentFeedContext';
import ShoutCard from './ShoutCard';

interface ShoutPageProps {
  shoutId: string;
  focusCommentId?: string;
}

const ShoutPage: React.FC<ShoutPageProps> = ({ shoutId, focusCommentId }) => {
  const returnToCommentFeed = useCommentFeedReturn(`/shout/${shoutId}`);
  const { prefs } = useContentPreferences();
  const { user } = useAuth();
  const [shout, setShout] = useState<Shout | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const userIdRef = useRef(user?.id);
  userIdRef.current = user?.id;

  useEffect(() => {
    setLoading(true);
    setError(null);
    setShout(null);
    fetch(`/api/v1/shouts/${shoutId}`, { credentials: 'include' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => {
        if (data.shout) setShout(data.shout);
        else setError('Запись не найдена');
      })
      .catch(() => setError('Не удалось загрузить запись'))
      .finally(() => setLoading(false));
  }, [shoutId]);

  function handleCommentAdded(_shoutId: string, comment: Comment) {
    setShout((prev) =>
      prev ? { ...prev, comments: [...(prev.comments || []), comment] } : prev
    );
  }

  function handleCommentDeleted(_shoutId: string, commentId: string) {
    const deletedQuote = { text: 'Комментарий удалён', deleted: true, author: null };
    setShout((prev) =>
      prev
        ? {
            ...prev,
            comments: (prev.comments || [])
              .filter((c) => c.id !== commentId)
              .map((c) => c.replyToId === commentId ? { ...c, quote: deletedQuote } : c),
          }
        : prev
    );
  }

  function handleShoutEdited(_shoutId: string, newContent: string) {
    setShout((prev) => prev ? { ...prev, content: newContent } : prev);
  }

  function handleCommentEdited(_shoutId: string, commentId: string, newContent: string) {
    const newSnippet = clientSnippet(newContent);
    setShout((prev) =>
      prev
        ? {
            ...prev,
            comments: (prev.comments || []).map((c) => {
              if (c.id === commentId) return { ...c, content: newContent };
              if (c.replyToId === commentId && c.quote && !c.quote.deleted) return { ...c, quote: { ...c.quote, text: newSnippet } };
              return c;
            }),
          }
        : prev
    );
  }

  function handleDelete() {
    // Zero comments: shout is fully removed, show the not-found state.
    // Otherwise mark as deleted in-place so comments remain visible.
    setShout((prev) => {
      if (prev && (prev.comments || []).length === 0) {
        setError('Запись не найдена');
        return null;
      }
      return prev ? { ...prev, isDeleted: true, content: '', media: undefined, user: null } : prev;
    });
  }

  const sseListeners = useMemo(() => ({
    delete_shout: (data: Record<string, unknown>) => {
      if (data.userId === userIdRef.current) return;
      if (data.shoutId === shoutId) {
        setShout((prev) =>
          prev ? { ...prev, isDeleted: true, content: '', media: undefined, user: null } : prev
        );
      }
    },
    remove_shout: (data: Record<string, unknown>) => {
      if (data.userId === userIdRef.current) return;
      if (data.shoutId === shoutId) {
        setError('Запись не найдена');
        setShout(null);
      }
    },
    new_comment: (data: Record<string, unknown>) => {
      if (data.userId === userIdRef.current) return;
      if (data.shoutId !== shoutId) return;
      const comment = data.comment as Comment | undefined;
      if (comment) {
        setShout((prev) =>
          prev ? { ...prev, comments: [...(prev.comments || []), comment] } : prev
        );
      }
    },
    delete_comment: (data: Record<string, unknown>) => {
      if (data.userId === userIdRef.current) return; // own deletions handled via handleCommentDeleted
      if (data.shoutId !== shoutId) return;
      const commentId = data.commentId as string;
      const deletedQuote = { text: 'Комментарий удалён', deleted: true, author: null };
      setShout((prev) =>
        prev
          ? {
              ...prev,
              comments: (prev.comments || [])
                .filter((c) => c.id !== commentId)
                .map((c) => c.replyToId === commentId ? { ...c, quote: deletedQuote } : c),
            }
          : prev
      );
    },
    edit_shout: (data: Record<string, unknown>) => {
      if (data.shoutId !== shoutId) return;
      const content = data.content as string;
      setShout((prev) => prev ? { ...prev, content } : prev);
    },
    edit_comment: (data: Record<string, unknown>) => {
      if (data.shoutId !== shoutId) return;
      const commentId = data.commentId as string;
      const content = data.content as string;
      const newSnippet = clientSnippet(content);
      setShout((prev) =>
        prev
          ? {
              ...prev,
              comments: (prev.comments || []).map((c) => {
                if (c.id === commentId) return { ...c, content };
                if (c.replyToId === commentId && c.quote && !c.quote.deleted) return { ...c, quote: { ...c.quote, text: newSnippet } };
                return c;
              }),
            }
          : prev
      );
    },
    shout_like: (data: Record<string, unknown>) => {
      if (data.userId === userIdRef.current) return;
      if (data.shoutId !== shoutId) return;
      const likes = data.likes as number;
      setShout((prev) => prev ? { ...prev, likes } : prev);
    },
    comment_like: (data: Record<string, unknown>) => {
      if (data.userId === userIdRef.current) return;
      const commentId = data.commentId as string;
      const likes = data.likes as number;
      setShout((prev) =>
        prev
          ? { ...prev, comments: (prev.comments || []).map((c) => c.id === commentId ? { ...c, likes } : c) }
          : prev
      );
    },
    poll_update: (data: Record<string, unknown>) => {
      const pollId = data.pollId as string;
      const options = data.options as { id: string; votes: number }[];
      const totalVoters = data.totalVoters as number;
      setShout((prev) => {
        if (!prev?.poll || prev.poll.id !== pollId) return prev;
        return {
          ...prev,
          poll: {
            ...prev.poll,
            totalVoters,
            options: prev.poll.options.map(o => {
              const updated = options.find(u => u.id === o.id);
              return updated ? { ...o, votes: updated.votes } : o;
            }),
          },
        };
      });
    },
  }), [shoutId]);

  useSSE(sseListeners);

  // Jump to the focused comment only once after the shout first loads
  const didScrollToComment = useRef(false);

  useEffect(() => {
    didScrollToComment.current = false;
  }, [focusCommentId]);

  useEffect(() => {
    if (!focusCommentId || !shout || didScrollToComment.current) return;
    const timer = setTimeout(() => {
      const el = document.getElementById(`comment-${focusCommentId}`);
      if (el) {
        el.scrollIntoView({ block: 'center' });
        didScrollToComment.current = true;
      }
    }, 50);
    return () => clearTimeout(timer);
  }, [focusCommentId, shout]);

  return (
    <div>
      <div className="flex items-center gap-4 mb-4">
        <button
          onClick={goBack}
          className="flex items-center gap-1.5 text-sm text-th-text-3 hover:text-th-text transition-colors"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M9.707 16.707a1 1 0 01-1.414 0l-6-6a1 1 0 010-1.414l6-6a1 1 0 011.414 1.414L5.414 9H17a1 1 0 110 2H5.414l4.293 4.293a1 1 0 010 1.414z" clipRule="evenodd" />
          </svg>
          Назад
        </button>
        {returnToCommentFeed && (
          <button
            onClick={returnToCommentFeed}
            className="flex items-center gap-1.5 text-sm text-th-text-3 hover:text-th-text transition-colors"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M9.707 16.707a1 1 0 01-1.414 0l-6-6a1 1 0 010-1.414l6-6a1 1 0 011.414 1.414L5.414 9H17a1 1 0 110 2H5.414l4.293 4.293a1 1 0 010 1.414z" clipRule="evenodd" />
            </svg>
            Назад к ленте комментариев
          </button>
        )}
      </div>

      {loading && (
        <div className="flex justify-center py-12">
          <div className="w-6 h-6 border-2 border-th-border border-t-th-text-3 rounded-full animate-spin" />
        </div>
      )}

      {error && (
        <div className="text-center text-th-text-3 py-12">{error}</div>
      )}

      {shout && (
        <div className="bg-th-feed rounded-xl px-5 py-4">
          <ShoutCard
            shout={shout}
            showMedia={prefs.showMedia}
            isThreadOpen
            pinCollapsible={false}
            onCommentAdded={handleCommentAdded}
            onDelete={handleDelete}
            onCommentDeleted={handleCommentDeleted}
            onShoutEdited={handleShoutEdited}
            onCommentEdited={handleCommentEdited}
          />
        </div>
      )}
    </div>
  );
};

export default ShoutPage;
