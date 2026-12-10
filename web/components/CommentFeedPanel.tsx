import React, { useEffect, useRef, useState } from 'react';
import {
  COMMENT_FEED_DESKTOP_ZOOM,
  COMMENT_FEED_MOBILE_ZOOM,
  COMMENT_FEED_SIDEBAR_WIDTH_PX,
  isCommentFeedDrawerLayout,
  isCommentFeedMobileLayout,
  isUnderIgnoredShout,
  useCommentFeed,
  type CommentFeedItem,
} from '../context/CommentFeedContext';
import { useContentPreferences, type ContentPreferences } from '../context/ContentPreferencesContext';
import { useIgnoredUsers } from '../context/IgnoredUsersContext';
import { navigateTo } from '../hooks/useRoute';
import type { CommentQuote } from '../types';
import { formatCommentFeedTime } from '../utils/commentFeedTime';
import { BLURRED_TEXT_CLASS, renderCommentFeedContent } from '../utils/renderContent';

const STICK_TOP_PX = 48;
/** A row this close in time to the newest comment counts as "at the newest". */
const NEWEST_TOLERANCE_MS = 5000;
const REVEAL_TITLE = 'Нажмите, чтобы показать';
// Must match <main>'s px-4 and #main-column's max-w-[700px] in App.tsx.
const MAIN_PAD_PX = 16;
const MAIN_COLUMN_MAX_PX = 700;
const PANEL_GAP_PX = 24;
const PAIR_MAX_PX = MAIN_PAD_PX + MAIN_COLUMN_MAX_PX + PANEL_GAP_PX + COMMENT_FEED_SIDEBAR_WIDTH_PX + MAIN_PAD_PX;
// Set per breakpoint by the style block in CommentFeedPanel; the fallback is the desktop value.
const COMMENT_FEED_ZOOM = `var(--comment-feed-zoom, ${COMMENT_FEED_DESKTOP_ZOOM})`;

type Navigate = (href: string) => void;

// Same rule as ShoutCard: a spoiler is always hidden, NSFW and politics follow the profile settings.
function tagHidesContent(tag: CommentFeedItem['shoutTag'], prefs: ContentPreferences): boolean {
  if (tag === 'spoiler') return true;
  if (tag === 'nsfw') return !prefs.showNsfw;
  if (tag === 'politics') return !prefs.showPolitics;
  return false;
}

function hasModifier(e: React.MouseEvent): boolean {
  return e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;
}

function MediaIcon({ blurred, className = '' }: { blurred: boolean; className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="currentColor"
      role="img"
      aria-label="Медиа"
      data-testid="comment-feed-media-icon"
      className={`shrink-0 w-3 h-3 text-th-text-4 ${blurred ? BLURRED_TEXT_CLASS : ''} ${className}`.trim()}
    >
      <title>Медиа</title>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M4 3a2 2 0 00-2 2v10a2 2 0 002 2h12a2 2 0 002-2V5a2 2 0 00-2-2H4zm12 12H4l4-8 3 6 2-4 3 6z"
      />
    </svg>
  );
}

function ProfileLink({
  userId,
  onNavigate,
  className,
  children,
}: {
  userId: string;
  onNavigate: Navigate;
  className: string;
  children: React.ReactNode;
}) {
  const href = `/profile/${userId}`;
  return (
    <a
      href={href}
      title="Открыть профиль"
      className={className}
      onClick={(e) => {
        e.stopPropagation();
        if (hasModifier(e)) return;
        e.preventDefault();
        onNavigate(href);
      }}
    >
      {children}
    </a>
  );
}

/** Clickable area of a row. Links inside it (profile, @mention) keep their own target. */
function NavZone({
  href,
  title,
  testId,
  className,
  onNavigate,
  children,
}: {
  href: string;
  title: string;
  testId: string;
  className: string;
  onNavigate: Navigate;
  children: React.ReactNode;
}) {
  return (
    <div
      role="link"
      tabIndex={0}
      title={title}
      data-feed-zone=""
      data-testid={testId}
      className={`cursor-pointer ${className}`}
      onClick={(e) => {
        if (hasModifier(e) || (e.target as HTMLElement).closest('a')) return;
        onNavigate(href);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onNavigate(href);
      }}
    >
      {children}
    </div>
  );
}

function IgnoreOverlay({ onReveal }: { onReveal: () => void }) {
  return (
    <button
      type="button"
      data-testid="comment-feed-ignore-overlay"
      title={REVEAL_TITLE}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onReveal();
      }}
      className="flex items-center gap-[0.5625rem] px-[0.5625rem] py-[0.1875rem] rounded-[0.375rem] cursor-pointer w-full text-left bg-th-text-4/40 text-th-text-4 hover:bg-th-text-4/50 transition-colors"
    >
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3 shrink-0" aria-hidden="true">
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M3.707 2.293a1 1 0 00-1.414 1.414l14 14a1 1 0 001.414-1.414l-1.473-1.473A10.014 10.014 0 0019.542 10C18.268 5.943 14.478 3 10 3a9.958 9.958 0 00-4.512 1.074l-1.78-1.781zm4.261 4.26l1.514 1.515a2.003 2.003 0 012.45 2.45l1.514 1.514a4 4 0 00-5.478-5.478z"
        />
        <path d="M12.454 16.697L9.75 13.992a4 4 0 01-3.742-3.741L2.335 6.578A9.98 9.98 0 00.458 10c1.274 4.057 5.065 7 9.542 7 .847 0 1.669-.105 2.454-.303z" />
      </svg>
      <span className="text-[0.59375rem] leading-3">Контент от этого пользователя скрыт</span>
    </button>
  );
}

function FeedAvatar({ item, onNavigate }: { item: CommentFeedItem; onNavigate: Navigate }) {
  const initial = (item.name || '?').trim().charAt(0).toUpperCase() || '?';
  const [broken, setBroken] = useState(false);
  const showImg = Boolean(item.avatar) && !broken;

  const inner = showImg ? (
    <img
      src={item.avatar}
      alt={item.name || ''}
      decoding="async"
      className="w-full h-full object-cover block"
      onError={() => setBroken(true)}
    />
  ) : (
    <span className="text-[0.375rem] leading-none font-bold text-th-text-4 select-none">{initial}</span>
  );

  const className =
    'shrink-0 w-[0.65625rem] h-[0.65625rem] rounded-full overflow-hidden bg-th-input flex items-center justify-center no-underline';

  if (!item.userId) {
    return <div className={className}>{inner}</div>;
  }

  return (
    <ProfileLink
      userId={item.userId}
      onNavigate={onNavigate}
      className={`${className} hover:ring-1 hover:ring-th-border`}
    >
      {inner}
    </ProfileLink>
  );
}

function FeedReplyQuote({
  shoutId,
  replyToId,
  quote,
  blurred,
  onNavigate,
}: {
  shoutId: string;
  replyToId: string;
  quote: CommentQuote | null;
  blurred: boolean;
  onNavigate: Navigate;
}) {
  const { isIgnored } = useIgnoredUsers();

  const className =
    'flex items-center gap-[0.1875rem] pr-[0.375rem] mb-[0.2625rem] rounded-[0.1875rem] bg-th-inset/40 text-th-text-4 text-[0.59375rem] leading-3 overflow-hidden w-full';

  const icon = (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className="shrink-0 w-[0.5625rem] h-[0.5625rem] opacity-50 block"
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M7.707 3.293a1 1 0 010 1.414L5.414 7H11a7 7 0 017 7v2a1 1 0 11-2 0v-2a5 5 0 00-5-5H5.414l2.293 2.293a1 1 0 11-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z"
      />
    </svg>
  );

  const quoteIgnored = Boolean(quote?.author && isIgnored(quote.author.id));
  if (!quote || quote.deleted || quoteIgnored) {
    return (
      <div className={className} data-testid="comment-feed-reply">
        {icon}
        <span className="italic truncate min-w-0">
          {quoteIgnored ? 'Ответ на комментарий игнорируемого пользователя' : 'Комментарий удалён'}
        </span>
      </div>
    );
  }

  return (
    <NavZone
      href={`/shout/${shoutId}?comment=${replyToId}`}
      title={blurred ? REVEAL_TITLE : 'Перейти к комментарию'}
      testId="comment-feed-reply"
      className={`${className} hover:bg-th-inset/70`}
      onNavigate={onNavigate}
    >
      {icon}
      {quote.author ? (
        <ProfileLink
          userId={quote.author.id}
          onNavigate={onNavigate}
          className="shrink-0 font-semibold text-blue-400 hover:underline"
        >
          @{quote.author.name}:
        </ProfileLink>
      ) : null}
      {/* A media-only quote is just the icon; its placeholder text is for the main feed. */}
      {!quote.mediaOnly && quote.text ? (
        <span className={`truncate min-w-0 ${blurred ? BLURRED_TEXT_CLASS : ''}`.trim()}>
          {quote.text}
        </span>
      ) : null}
      {quote.mediaOnly || quote.hasMedia ? <MediaIcon blurred={blurred} /> : null}
    </NavZone>
  );
}

function FeedRow({
  item,
  softHidden,
  tagHidden,
  onRevealIgnored,
  onRevealTag,
  onNavigate,
}: {
  item: CommentFeedItem;
  softHidden: boolean;
  tagHidden: boolean;
  onRevealIgnored: () => void;
  onRevealTag: () => void;
  onNavigate: Navigate;
}) {
  const { isIgnored } = useIgnoredUsers();
  if (isUnderIgnoredShout(item, isIgnored)) return null;

  const commentHref = `/shout/${item.shoutId}?comment=${item.id}`;
  const shoutHref = `/shout/${item.shoutId}`;
  const renderOptions = { onMentionNavigate: onNavigate, blurred: tagHidden };

  // Capture phase, so the first hit on a hidden row only reveals it — whatever it
  // landed on (zone, inline spoiler). Profile and @mention links stay direct.
  const revealInsteadOfActing = (e: React.SyntheticEvent) => {
    const target = e.target as HTMLElement;
    if (!target.closest('[data-feed-zone]') || target.closest('a')) return;
    e.preventDefault();
    e.stopPropagation();
    onRevealTag();
  };

  return (
    <article
      className="block px-3 py-[10.5px] rounded-[0.5625rem] mb-3 bg-th-feed max-h-[200px] overflow-hidden"
      data-testid="comment-feed-row"
      data-comment-id={item.id}
      onClickCapture={tagHidden ? revealInsteadOfActing : undefined}
      onKeyDownCapture={
        tagHidden
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') revealInsteadOfActing(e);
            }
          : undefined
      }
    >
      <NavZone
          href={shoutHref}
          title={tagHidden ? REVEAL_TITLE : 'Перейти к воплю'}
          testId="comment-feed-shout-quote"
          className="flex items-center gap-1 min-w-0 text-th-text-4 text-[0.59375rem] leading-3 font-normal mb-[7.5px] px-[0.375rem] py-[0.1875rem] rounded-[0.1875rem] bg-th-inset/40 hover:bg-th-inset/70"
          onNavigate={onNavigate}
        >
          {item.shoutPreview ? (
            <span className="truncate min-w-0 [unicode-bidi:isolate]">
              {renderCommentFeedContent(item.shoutPreview, renderOptions)}
            </span>
          ) : item.shoutHasMedia ? null : (
            <span>—</span>
          )}
          {item.shoutHasMedia ? <MediaIcon blurred={tagHidden} /> : null}
        </NavZone>

      <div className="border-l-[1.5px] border-th-border-2 pl-3">
        {softHidden ? (
          <IgnoreOverlay onReveal={onRevealIgnored} />
        ) : (
          <>
            {item.replyToId ? (
              <FeedReplyQuote
                shoutId={item.shoutId}
                replyToId={item.replyToId}
                quote={item.quote}
                blurred={tagHidden}
                onNavigate={onNavigate}
              />
            ) : null}

            <div className="flex items-center gap-[0.375rem] mb-[0.2625rem] min-w-0">
              <FeedAvatar item={item} onNavigate={onNavigate} />
              <div className="flex-1 min-w-0 flex items-baseline flex-wrap gap-[0.375rem]">
                {item.userId ? (
                  <ProfileLink
                    userId={item.userId}
                    onNavigate={onNavigate}
                    className="text-[11.25px] leading-[0.9375rem] font-bold text-th-text-2 truncate max-w-[70%] hover:underline underline-offset-2"
                  >
                    {item.name || '…'}
                  </ProfileLink>
                ) : (
                  <span className="text-[11.25px] leading-[0.9375rem] font-bold text-th-text-2 truncate max-w-[70%]">
                    {item.name || '…'}
                  </span>
                )}
                <span
                  className="text-[0.59375rem] leading-3 text-th-text-4 shrink-0"
                  title={item.timestamp}
                >
                  {formatCommentFeedTime(item.timestamp)}
                </span>
              </div>
            </div>

            {item.content || item.hasMedia ? (
              <NavZone
                href={commentHref}
                title={tagHidden ? REVEAL_TITLE : 'Перейти к комментарию'}
                testId="comment-feed-body"
                // items-end keeps the icon on the last text line even when the text is clamped.
                className="flex items-end gap-1"
                onNavigate={onNavigate}
              >
                {item.content ? (
                  <div
                    className={`min-w-0 text-th-text-2 text-[11.25px] font-normal leading-relaxed break-words whitespace-pre-wrap [unicode-bidi:isolate] ${
                      // The reply line takes one of the row's six lines.
                      item.replyToId ? 'line-clamp-3' : 'line-clamp-4'
                    }`}
                  >
                    {renderCommentFeedContent(item.content, renderOptions)}
                  </div>
                ) : null}
                {item.hasMedia ? <MediaIcon blurred={tagHidden} className="mb-[3px]" /> : null}
              </NavZone>
            ) : null}
          </>
        )}
      </div>
    </article>
  );
}

function topVisibleRowIsNearNewest(list: HTMLElement, items: CommentFeedItem[]): boolean {
  if (!items.length) return false;
  const listTop = list.getBoundingClientRect().top;
  const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-comment-id]'));
  const topRow = rows.find((row) => row.getBoundingClientRect().bottom > listTop);
  const topItem = topRow && items.find((item) => item.id === topRow.dataset.commentId);
  if (!topItem) return false;
  return Date.parse(items[0].timestamp) - Date.parse(topItem.timestamp) <= NEWEST_TOLERANCE_MS;
}

const CommentFeedPanel: React.FC = () => {
  const {
    panelOpen,
    setPanelOpen,
    items,
    stickToTop,
    setStickToTop,
    isSoftHidden,
    revealIgnored,
    rememberReturnPoint,
    restorePoint,
    clearRestorePoint,
  } = useCommentFeed();
  const { prefs } = useContentPreferences();

  const [revealedTagIds, setRevealedTagIds] = useState<Set<string>>(() => new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const lastScrollTopRef = useRef(0);
  const tappedRowRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!panelOpen || !stickToTop) return;
    lastScrollTopRef.current = 0;
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [panelOpen, stickToTop, items]);

  // Measured against offsetTop rather than the viewport, so the feed's zoom cancels out.
  // A passive effect, so it runs after the provider has applied the overlay layout.
  useEffect(() => {
    const list = listRef.current;
    if (!panelOpen || !restorePoint || !list) return;
    const anchor = restorePoint.anchorId
      ? list.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(restorePoint.anchorId)}"]`)
      : null;
    list.scrollTop = anchor ? anchor.offsetTop + restorePoint.anchorDelta : restorePoint.scrollTop;
    lastScrollTopRef.current = list.scrollTop;
    // Landing at the top fires no scroll event (scrollTop is already 0), so decide here.
    setStickToTop(list.scrollTop <= STICK_TOP_PX);
    clearRestorePoint();
  }, [panelOpen, restorePoint, clearRestorePoint, setStickToTop]);

  // On mobile the overlay closes on navigation (see the provider); remember the spot first so
  // the shout page can offer the way back. The desktop sidebar stays open and needs neither.
  const onNavigate = (href: string) => {
    const list = listRef.current;
    if (isCommentFeedMobileLayout() && panelOpen && list) {
      const row = tappedRowRef.current;
      rememberReturnPoint({
        path: new URL(href, window.location.origin).pathname,
        anchorId: row?.dataset.commentId ?? null,
        anchorDelta: row ? list.scrollTop - row.offsetTop : 0,
        scrollTop: list.scrollTop,
      });
    }
    navigateTo(href);
  };

  const onListScroll = () => {
    const list = listRef.current;
    if (!list) return;
    const scrollingUp = list.scrollTop < lastScrollTopRef.current;
    lastScrollTopRef.current = list.scrollTop;
    // The time tolerance only counts while moving toward the newest row; otherwise a
    // burst of near-simultaneous comments would pin the list and block scrolling away.
    setStickToTop(
      list.scrollTop <= STICK_TOP_PX || (scrollingUp && topVisibleRowIsNearNewest(list, items)),
    );
  };

  const jumpToNewest = () => {
    setStickToTop(true);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  useEffect(() => {
    if (!panelOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isCommentFeedDrawerLayout()) setPanelOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [panelOpen, setPanelOpen]);

  const revealTag = (commentId: string) => {
    setRevealedTagIds((prev) => new Set(prev).add(commentId));
  };

  if (!panelOpen) return null;

  return (
    <>
      {/*
        The feed sits a fixed gap left of the panel and the pair is centred together: <main> reserves
        the panel's width plus its own side padding, and the panel mirrors that padding on the right.
        When there is no spare width the feed shrinks first. Below 1024px it would get too narrow, so
        the panel becomes a drawer, then a full-screen overlay.
      */}
      <style>{`
        html.comment-feed-open {
          --comment-feed-zoom: ${COMMENT_FEED_DESKTOP_ZOOM};
        }
        #comment-feed-panel {
          width: ${COMMENT_FEED_SIDEBAR_WIDTH_PX}px;
        }
        #comment-feed-backdrop {
          display: none;
        }
        @media (min-width: 1024px) {
          html.comment-feed-open main {
            max-width: ${PAIR_MAX_PX}px;
            padding-right: ${PANEL_GAP_PX + COMMENT_FEED_SIDEBAR_WIDTH_PX + MAIN_PAD_PX}px;
          }
          #comment-feed-panel {
            right: calc(max(0px, (100% - ${PAIR_MAX_PX}px) / 2) + ${MAIN_PAD_PX}px);
            border-right-width: 1px;
          }
        }
        @media (min-width: 768px) and (max-width: 1023px) {
          #comment-feed-panel {
            box-shadow: -8px 0 24px rgb(0 0 0 / 0.25);
          }
          #comment-feed-backdrop {
            display: block;
          }
        }
        @media (max-width: 767px) {
          html.comment-feed-open {
            --comment-feed-zoom: ${COMMENT_FEED_MOBILE_ZOOM};
            overflow: hidden;
          }
          html.comment-feed-open #main-column {
            visibility: hidden;
            pointer-events: none;
          }
          #comment-feed-panel {
            left: 0;
            width: 100%;
            border-left: 0;
            z-index: 45;
          }
        }
      `}</style>

      <div
        id="comment-feed-backdrop"
        aria-hidden="true"
        className="fixed inset-0 top-[52px] z-[39] bg-black/40"
        onClick={() => setPanelOpen(false)}
      />

      <aside
        id="comment-feed-panel"
        aria-label="Лента комментов"
        className="fixed top-[52px] right-0 bottom-0 z-40 flex flex-col bg-th-page border-l border-th-border text-th-text"
      >
        {/*
          Zoom spans the whole content, scroller included, so the list and its rows are measured
          in one coordinate space (browsers disagree on how getBoundingClientRect treats zoom).
          Inset 0 rather than explicit sizes: browsers disagree on how zoom scales percentages.
        */}
        <div className="absolute inset-0 flex flex-col" style={{ zoom: COMMENT_FEED_ZOOM }}>
          {!stickToTop && items.length > 0 && (
            <button
              type="button"
              onClick={jumpToNewest}
              aria-label="К новым"
              title="К новым"
              className="absolute left-1/2 top-2.5 -translate-x-1/2 z-[2] inline-flex items-center justify-center w-8 h-8 border border-th-border bg-th-elevated text-th-text rounded-full cursor-pointer shadow-md"
            >
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M10 17a1 1 0 01-1-1V6.414L5.707 9.707a1 1 0 01-1.414-1.414l5-5a1 1 0 011.414 0l5 5a1 1 0 01-1.414 1.414L11 6.414V16a1 1 0 01-1 1z"
                />
              </svg>
            </button>
          )}

          {/* rtl on the scroller puts its scrollbar on the left; the content flips back to ltr. */}
          <div
            ref={listRef}
            data-testid="comment-feed-list"
            className="flex-1 overflow-y-auto overscroll-contain min-h-0 [direction:rtl]"
            onScroll={onListScroll}
            onClickCapture={(e) => {
              tappedRowRef.current = (e.target as HTMLElement).closest<HTMLElement>('[data-comment-id]');
            }}
          >
            <div className="p-2 [direction:ltr]">
              {items.length === 0 ? (
                <div className="px-3 py-6 text-center text-th-text-4 text-[13px]">
                  Пока нет комментов — ждём обновления…
                </div>
              ) : (
                items.map((item) => (
                  <FeedRow
                    key={item.id}
                    item={item}
                    softHidden={isSoftHidden(item)}
                    tagHidden={tagHidesContent(item.shoutTag, prefs) && !revealedTagIds.has(item.id)}
                    onRevealIgnored={() => revealIgnored(item.id)}
                    onRevealTag={() => revealTag(item.id)}
                    onNavigate={onNavigate}
                  />
                ))
              )}
            </div>
          </div>
        </div>
      </aside>
    </>
  );
};

export default CommentFeedPanel;
