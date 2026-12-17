export interface User {
  id: string;
  name: string;
  avatar: string;
  isBanned?: boolean;
}

export interface UserProfile {
  id: string;
  name: string;
  avatar: string;
  isBanned?: boolean;
  email?: string;
  showNsfw?: boolean;
  showPolitics?: boolean;
  createdAt: string;
  shoutCount?: number;
  isOwner: boolean;
}

export type ShoutMedia =
  // `thumb` is present only for animated images, `full` only for still ones —
  // the other variant is not generated (feature 008). `url` is always present.
  | { type: 'image'; url: string; thumb?: string; full?: string; width: number; height: number; animated?: boolean; gif?: string; orientation?: number }
  // `url` is optional because an expired video has no file to point at
  // (feature 011). Optional rather than absent-by-convention so every
  // `<video src=…>` call site is forced to be revisited by the type checker
  // instead of silently receiving undefined.
  | { type: 'video'; url?: string; thumb?: string; width?: number; height?: number; expired?: boolean }
  | { type: 'youtube'; videoId: string; embedUrl: string; title?: string | null; channel?: string | null }
  | { type: 'giphy'; giphyId: string; url: string; still: string; width: number; height: number };

/**
 * One item of a multi-media gallery (feature 006).
 *
 * Deliberately NOT named `ShoutMedia` — that name is already the Prisma
 * join-row model (shout_id/media_id/position) on the backend, and colliding
 * would make the two easy to confuse. A gallery item is the *wire* shape
 * produced by `buildMedia()`, identical to the single `media` field.
 *
 * Galleries only ever contain static images (invariant I4, revised 2026-07-31
 * — GIFs are permanently excluded from any 2+-item gallery), so this narrows
 * ShoutMedia to its image variant. The variant's own `animated`/`gif` fields
 * remain in the type (a single, non-gallery attachment can still be a GIF),
 * but a `GalleryItem[]` gallery array never has them set.
 */
export type GalleryItem = Extract<ShoutMedia, { type: 'image' }>;

export interface CommentQuote {
  text: string;
  deleted: boolean;
  mediaOnly?: boolean;
  /** The quoted comment has an attachment, with or without text. */
  hasMedia?: boolean;
  author: { id: string; name: string } | null;
}

/** Parent-shout context sent with a comment by `GET /comments` and the `new_comment` event. */
export interface ShoutSummary {
  id: string;
  userId: string;
  content: string;
  isDeleted: boolean;
  visibilityTag: NonNullable<Shout['visibilityTag']>;
  hasMedia: boolean;
}

export interface Comment {
  id: string;
  shoutId: string;
  user: User;
  content: string;
  timestamp: string;
  likes: number;
  likedBy?: string[];
  media?: ShoutMedia;
  /** Ordered gallery; present only when 2+ items are attached (contract G3). */
  gallery?: GalleryItem[];
  replyToId?: string | null;
  quote?: CommentQuote | null;
}

export interface MentionUser {
  id: string;
  name: string;
  avatar: string;
}

export type EventNotificationType =
  | 'event_award_pending'
  | 'event_award_rejected'
  | 'event_award_delivered'
  | 'event_award_forfeited';

export interface Notification {
  id: string;
  type: 'mention' | 'reply' | EventNotificationType;
  actor: { id: string; name: string; avatar: string };
  shoutId: string | null;
  commentId: string | null;
  isRead: boolean;
  timestamp: string;
  snippet?: string;
  /** Present for the event_award_* types (feature 014). */
  event?: {
    title: string;
    /** null once the event is hidden: the item then has no link. */
    path: string | null;
    reward_title: string;
    reason: string | null;
    can_choose: boolean;
  };
}

export interface PollOption {
  id: string;
  text: string;
  votes: number;
}

export interface Poll {
  id: string;
  multi: boolean;
  options: PollOption[];
  userVotes: string[];
  totalVoters: number;
}

export type SocialType = 'steam' | 'playstation' | 'xbox' | 'battlenet' | 'epicgames' | 'retroachievements' | 'exophase' | 'backloggd' | 'youtube' | 'myshows' | 'telegram' | 'x' | 'discord' | 'boosty';

export interface SocialDto {
  type: SocialType;
  url: string;
  display_name: string;
}

export interface Shout {
  id: string;
  user: User | null;
  content: string;
  timestamp: string;
  likes: number;
  likedBy?: string[];
  media?: ShoutMedia;
  /** Ordered gallery; present only when 2+ items are attached (contract G3). */
  gallery?: GalleryItem[];
  comments?: Comment[];
  visibilityTag?: '' | 'spoiler' | 'nsfw' | 'politics';
  poll?: Poll;
  isDeleted?: boolean;
  isPinned?: boolean;
}
/* ───────────── Events platform (feature 014), contracts/events-api.md ───────────── */

/** The phases a visible event can be in; draft and hidden are 404s. `delivering` is read-only. */
export type EventPhase = 'active' | 'claiming' | 'delivering';

/** A reward as the admin set it, copied onto the award when it is fixed. */
export interface EventReward {
  title: string;
  cap_minor: number;
  min_points?: number;
  top_rank?: number;
}

/** The chosen game: only the parsed store link; nobody checks a price automatically. */
export interface EventChoice {
  app_id: number;
  app_url: string;
}

export type EventAwardStatus = 'pending_choice' | 'chosen' | 'rejected' | 'delivered' | 'forfeited';

export interface EventAward {
  id: string;
  status: EventAwardStatus;
  reward: EventReward;
  currency: string;
  choice: EventChoice | null;
  reason: string | null;
  delivered_at: string | null;
  can_choose: boolean;
}

/** The shell's part of every event page; `M`, `V` and `G` are the mechanic's name, view and game block. */
interface EventPageStateOf<M extends string, V, G> {
  event: {
    slug: string;
    title: string;
    description: string;
    mechanic: M;
    /** Key into web/events/frontends.ts; must match api/src/events/frontends.js. */
    frontend: string | null;
    phase: EventPhase;
    dates: Record<'starts_at' | 'ends_at' | 'claim_ends_at', string | null>;
    view: V;
  };
  eligibility: { eligible: boolean; reasons: string[] };
  me: { /** steamcommunity.com/profiles/<steamID64>, where gifts go. */ steam_url: string } | null;
  awards: EventAward[];
  game: G;
  server_now: string;
}

/* The points mechanic (api/src/events/mechanics/points). */

export interface PointsOutcome {
  label: string;
  points: number;
  weight: number;
  jackpot: boolean;
}

export interface PointsView {
  outcomes: PointsOutcome[];
  allowance: { per_period: number; period: string };
  milestones: { min_points: number; title: string; cap_minor: number }[];
  top_rewards: { top_rank: number; title: string; cap_minor: number }[];
  /** 0 hides the top list. */
  top_list_size: number;
  currency: string;
}

export interface PointsMe {
  points: number;
  /** null for a participant who does not count in the ranking. */
  place: number | null;
  next_milestone: { min_points: number; remaining: number } | null;
  plays_left: number;
  /** null while plays are left today. */
  next_play_at: string | null;
}

export interface PointsTopEntry {
  place: number;
  username: string;
  points: number;
}

export interface PointsGame {
  me: PointsMe | null;
  top: PointsTopEntry[];
}

export type PointsPageState = EventPageStateOf<'points', PointsView, PointsGame>;

/** Every mechanic's page state; narrow on `event.mechanic`. */
export type EventPageState = PointsPageState;

export interface PointsPlayResult {
  result: { outcome_index: number; label: string; points: number; jackpot: boolean };
  replayed: boolean;
  game: PointsGame;
  server_now: string;
}
