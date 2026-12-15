-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "payload" JSONB;

-- CreateTable
CREATE TABLE "events" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "mechanic" TEXT NOT NULL,
    "frontend" TEXT,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "claim_ends_at" TIMESTAMP(3),
    "game_config" JSONB NOT NULL DEFAULT '{}',
    "eligibility" JSONB NOT NULL DEFAULT '{}',
    "gifting_profile_url" TEXT,
    "top_list_size" INTEGER NOT NULL DEFAULT 10,
    "awards_fixed_at" TIMESTAMP(3),
    "unclaimed_forfeited_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_prizes" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "quantity" INTEGER,
    "remaining" INTEGER,
    "price_cap_minor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "award_rule" JSONB NOT NULL,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "retired_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_prizes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_participants" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "steam_id" TEXT NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    "reached_points_at" TIMESTAMP(3),
    "state" JSONB NOT NULL DEFAULT '{}',
    "kind_data" JSONB NOT NULL DEFAULT '{}',
    "last_action_at" TIMESTAMP(3),
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_actions" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "points_delta" INTEGER NOT NULL,
    "input" JSONB NOT NULL DEFAULT '{}',
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_awards" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "prize_id" TEXT NOT NULL,
    "action_id" TEXT,
    "status" TEXT NOT NULL,
    "choice" JSONB,
    "target" JSONB NOT NULL DEFAULT '{}',
    "reason" TEXT,
    "forfeit_reason" TEXT,
    "delivered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_awards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "events_slug_key" ON "events"("slug");

-- CreateIndex
CREATE INDEX "event_prizes_event_id_idx" ON "event_prizes"("event_id");

-- CreateIndex
CREATE INDEX "event_participants_event_id_points_reached_points_at_idx" ON "event_participants"("event_id", "points" DESC, "reached_points_at");

-- CreateIndex
CREATE UNIQUE INDEX "event_participants_event_id_steam_id_key" ON "event_participants"("event_id", "steam_id");

-- CreateIndex
CREATE UNIQUE INDEX "event_participants_event_id_user_id_key" ON "event_participants"("event_id", "user_id");

-- CreateIndex
CREATE INDEX "event_actions_event_id_user_id_period_key_idx" ON "event_actions"("event_id", "user_id", "period_key");

-- CreateIndex
CREATE UNIQUE INDEX "event_actions_event_id_user_id_idempotency_key_key" ON "event_actions"("event_id", "user_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "event_awards_event_id_status_idx" ON "event_awards"("event_id", "status");

-- CreateIndex
CREATE INDEX "event_awards_event_id_user_id_idx" ON "event_awards"("event_id", "user_id");

-- CreateIndex
CREATE INDEX "event_awards_prize_id_idx" ON "event_awards"("prize_id");

-- AddForeignKey
ALTER TABLE "event_prizes" ADD CONSTRAINT "event_prizes_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_participants" ADD CONSTRAINT "event_participants_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_participants" ADD CONSTRAINT "event_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_actions" ADD CONSTRAINT "event_actions_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_actions" ADD CONSTRAINT "event_actions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_awards" ADD CONSTRAINT "event_awards_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_awards" ADD CONSTRAINT "event_awards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_awards" ADD CONSTRAINT "event_awards_prize_id_fkey" FOREIGN KEY ("prize_id") REFERENCES "event_prizes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_awards" ADD CONSTRAINT "event_awards_action_id_fkey" FOREIGN KEY ("action_id") REFERENCES "event_actions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────────── Starting data (feature 014) ─────────────

-- System account «Администрация»: sender of event notifications. The password hash
-- '!' can never match a bcrypt comparison, so the account cannot log in.
INSERT INTO "users" ("id", "username", "password_hash", "avatar", "email", "is_banned", "created_at")
VALUES (
  '00000000-0000-4000-8000-000000000001',
  'Администрация',
  '!',
  'https://api.dicebear.com/7.x/thumbs/svg?seed=%D0%90%D0%B4%D0%BC%D0%B8%D0%BD%D0%B8%D1%81%D1%82%D1%80%D0%B0%D1%86%D0%B8%D1%8F',
  NULL,
  0,
  CURRENT_TIMESTAMP
);

-- First event, seeded as a draft with no dates. It goes live only once the admin sets
-- starts_at, and that save is refused until the null «Зарегистрирован до» and the
-- gifting link are filled in (FR-012).
INSERT INTO "events" ("id", "slug", "title", "description", "mechanic", "frontend", "game_config", "eligibility", "top_list_size")
VALUES (
  '00000000-0000-4000-8000-0000000e0001',
  'winter-sale-2026',
  'Зимняя распродажа',
  'Крутите колесо раз в день, копите очки и выигрывайте игры в Steam.',
  'points',
  'winter-wheel',
  '{"allowance":{"per_period":1,"period":"calendar_day"},"source":{"type":"weighted_draw","outcomes":[
    {"label":"+10","points":10,"weight":291,"jackpot":false},
    {"label":"+20","points":20,"weight":250,"jackpot":false},
    {"label":"+30","points":30,"weight":180,"jackpot":false},
    {"label":"+50","points":50,"weight":120,"jackpot":false},
    {"label":"+75","points":75,"weight":80,"jackpot":false},
    {"label":"+100","points":100,"weight":50,"jackpot":false},
    {"label":"+200","points":200,"weight":20,"jackpot":false},
    {"label":"Джекпот","points":500,"weight":7,"jackpot":true},
    {"label":"Суперджекпот","points":1000,"weight":2,"jackpot":true}]}}',
  '{"registered_before":null,"min_shouts":1}',
  10
);

INSERT INTO "event_prizes" ("id", "event_id", "kind", "title", "quantity", "remaining", "price_cap_minor", "currency", "award_rule", "meta") VALUES
  ('00000000-0000-4000-8000-0000000e0101', '00000000-0000-4000-8000-0000000e0001', 'steam_gift', 'Игра из списка желаемого до 5 €', NULL, NULL, 500, 'EUR', '{"type":"milestone","threshold":300}', '{"store_country":"nl"}'),
  ('00000000-0000-4000-8000-0000000e0102', '00000000-0000-4000-8000-0000000e0001', 'steam_gift', 'Игра из списка желаемого до 15 €', NULL, NULL, 1500, 'EUR', '{"type":"milestone","threshold":500}', '{"store_country":"nl"}'),
  ('00000000-0000-4000-8000-0000000e0103', '00000000-0000-4000-8000-0000000e0001', 'steam_gift', 'Игра из списка желаемого до 30 €', NULL, NULL, 3000, 'EUR', '{"type":"milestone","threshold":1100}', '{"store_country":"nl"}'),
  ('00000000-0000-4000-8000-0000000e0104', '00000000-0000-4000-8000-0000000e0001', 'steam_gift', 'Абсолютный победитель: игра до 100 €', NULL, NULL, 10000, 'EUR', '{"type":"top","rank":1}', '{"store_country":"nl"}');
