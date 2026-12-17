-- CreateEnum
CREATE TYPE "event_mechanic" AS ENUM ('points');

-- CreateEnum
CREATE TYPE "event_award_status" AS ENUM ('pending_choice', 'chosen', 'rejected', 'delivered', 'forfeited');

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "payload" JSONB;

-- CreateTable
CREATE TABLE "events" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "mechanic" "event_mechanic" NOT NULL,
    "frontend" TEXT,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "claim_ends_at" TIMESTAMP(3),
    "game_config" JSONB NOT NULL DEFAULT '{}',
    "eligibility" JSONB NOT NULL DEFAULT '{}',
    "awards_fixed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_participants" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "steam_id" TEXT NOT NULL,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_awards" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "reward" JSONB NOT NULL,
    "status" "event_award_status" NOT NULL,
    "choice" JSONB,
    "reason" TEXT,
    "delivered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_awards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_points_scores" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    "reached_points_at" TIMESTAMP(3),

    CONSTRAINT "event_points_scores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_points_spins" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "period_key" DATE NOT NULL,
    "outcome_index" INTEGER NOT NULL,
    "points" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_points_spins_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "events_slug_key" ON "events"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "event_participants_event_id_user_id_key" ON "event_participants"("event_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "event_participants_event_id_steam_id_key" ON "event_participants"("event_id", "steam_id");

-- CreateIndex
CREATE INDEX "event_awards_event_id_status_idx" ON "event_awards"("event_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "event_awards_event_id_user_id_key" ON "event_awards"("event_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "event_points_scores_event_id_user_id_key" ON "event_points_scores"("event_id", "user_id");

-- CreateIndex
CREATE INDEX "event_points_scores_event_id_points_reached_points_at_idx" ON "event_points_scores"("event_id", "points" DESC, "reached_points_at");

-- CreateIndex
CREATE INDEX "event_points_spins_event_id_user_id_period_key_idx" ON "event_points_spins"("event_id", "user_id", "period_key");

-- CreateIndex
CREATE UNIQUE INDEX "event_points_spins_event_id_user_id_idempotency_key_key" ON "event_points_spins"("event_id", "user_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "event_participants" ADD CONSTRAINT "event_participants_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_participants" ADD CONSTRAINT "event_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_awards" ADD CONSTRAINT "event_awards_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_awards" ADD CONSTRAINT "event_awards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_awards" ADD CONSTRAINT "event_awards_event_id_user_id_fkey" FOREIGN KEY ("event_id", "user_id") REFERENCES "event_participants"("event_id", "user_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_points_scores" ADD CONSTRAINT "event_points_scores_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_points_scores" ADD CONSTRAINT "event_points_scores_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_points_scores" ADD CONSTRAINT "event_points_scores_event_id_user_id_fkey" FOREIGN KEY ("event_id", "user_id") REFERENCES "event_participants"("event_id", "user_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_points_spins" ADD CONSTRAINT "event_points_spins_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_points_spins" ADD CONSTRAINT "event_points_spins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_points_spins" ADD CONSTRAINT "event_points_spins_event_id_user_id_fkey" FOREIGN KEY ("event_id", "user_id") REFERENCES "event_participants"("event_id", "user_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- ───────────── Starting data (feature 014) ─────────────

-- System account «Администрация»: sender of event notifications. The password hash
-- '!' can never match a bcrypt comparison, so the account cannot log in. The emoji in
-- the name cannot appear in a user's name, so no one can register a look-alike.
INSERT INTO "users" ("id", "username", "password_hash", "avatar", "email", "is_banned", "created_at")
VALUES (
  '00000000-0000-4000-8000-000000000001',
  '🛡️ Администрация',
  '!',
  'https://api.dicebear.com/7.x/thumbs/svg?seed=%F0%9F%9B%A1%EF%B8%8F%20%D0%90%D0%B4%D0%BC%D0%B8%D0%BD%D0%B8%D1%81%D1%82%D1%80%D0%B0%D1%86%D0%B8%D1%8F',
  NULL,
  0,
  CURRENT_TIMESTAMP
);

-- First event, seeded as a draft with no dates. It goes live only once the admin sets
-- starts_at, and that save is refused until the null «Зарегистрирован до» is filled in
-- (FR-012).
INSERT INTO "events" ("id", "slug", "title", "description", "mechanic", "frontend", "game_config", "eligibility")
VALUES (
  '00000000-0000-4000-8000-0000000e0001',
  'winter-sale-2026',
  'Зимняя распродажа',
  'Крутите колесо три раза в день, копите очки и получите шанс выиграть игру в Steam.',
  'points',
  'winter-wheel',
  '{"allowance":{"per_period":3,"period":"calendar_day"},"source":{"type":"weighted_draw","outcomes":[
    {"label":"+3","points":3,"weight":291,"jackpot":false},
    {"label":"+5","points":5,"weight":250,"jackpot":false},
    {"label":"+10","points":10,"weight":180,"jackpot":false},
    {"label":"+15","points":15,"weight":120,"jackpot":false},
    {"label":"+20","points":20,"weight":80,"jackpot":false},
    {"label":"+30","points":30,"weight":50,"jackpot":false},
    {"label":"+60","points":60,"weight":20,"jackpot":false},
    {"label":"Джекпот","points":300,"weight":7,"jackpot":true},
    {"label":"Суперджекпот","points":600,"weight":2,"jackpot":true}]},
  "rewards":[
    {"min_points":300,"title":"Игра из списка желаемого до 5 €","cap_minor":500},
    {"min_points":500,"title":"Игра из списка желаемого до 15 €","cap_minor":1500},
    {"min_points":1100,"title":"Игра из списка желаемого до 30 €","cap_minor":3000},
    {"top_rank":1,"title":"Абсолютный победитель: игра до 100 €","cap_minor":10000}],
  "top_list_size":10}',
  '{"registered_before":null,"min_shouts":1}'
);
