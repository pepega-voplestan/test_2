-- System account «Администрация»: the sender of system notices (wheel claim updates), so every
-- notification keeps a real actor. Its id is SYSTEM_USER_ID in api/src/helpers/system-user.js.
-- Nobody can log in to it: "!" is never a valid bcrypt hash, and it has no email for a reset.
-- An existing account with this name (in any letter case) stops the migration instead of being reused.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "users" WHERE lower("username") = lower('Администрация')) THEN
    RAISE EXCEPTION 'Username «Администрация» is already taken: rename that account, then deploy again';
  END IF;
END $$;

INSERT INTO "users" ("id", "username", "password_hash", "avatar")
VALUES ('00000000-0000-4000-8000-000000000001', 'Администрация', '!', '/favicon.svg');

-- CreateTable
CREATE TABLE "campaigns" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "mechanic" TEXT NOT NULL DEFAULT 'wheel',
    "play_starts_at" TIMESTAMP(3) NOT NULL,
    "play_ends_at" TIMESTAMP(3) NOT NULL,
    "lock_at" TIMESTAMP(3) NOT NULL,
    "choice_deadline_at" TIMESTAMP(3) NOT NULL,
    "repick_deadline_at" TIMESTAMP(3) NOT NULL,
    "sale_ends_at" TIMESTAMP(3) NOT NULL,
    "account_cutoff_at" TIMESTAMP(3) NOT NULL,
    "gifting_steam_url" TEXT NOT NULL DEFAULT '',
    "grand_prize_cap_cents" INTEGER NOT NULL DEFAULT 10000,
    "plays_per_day" INTEGER NOT NULL DEFAULT 1,
    "claims_per_user" INTEGER NOT NULL DEFAULT 1,
    "accounts_per_steam" INTEGER NOT NULL DEFAULT 1,
    "locked_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_outcomes" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'points',
    "points" INTEGER NOT NULL,
    "weight" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "is_jackpot" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "campaign_outcomes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_tiers" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "threshold" INTEGER NOT NULL,
    "cap_cents" INTEGER NOT NULL,
    "label" TEXT NOT NULL,

    CONSTRAINT "campaign_tiers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_participants" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "steam_url" TEXT NOT NULL,
    "steam_key" TEXT NOT NULL,
    "first_play_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_plays" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "outcome_id" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_plays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_claims" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "tier_id" TEXT,
    "is_grand_prize" BOOLEAN NOT NULL DEFAULT false,
    "steam_app_id" INTEGER,
    "steam_app_url" TEXT,
    "steam_app_name" TEXT,
    "steam_url" TEXT,
    "profile_checked_at" TIMESTAMP(3),
    "profile_checked_note" TEXT,
    "price_cents" INTEGER,
    "price_currency" TEXT,
    "price_checked_at" TIMESTAMP(3),
    "reason" TEXT,
    "handled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaign_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "steam_link_change_requests" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "old_url" TEXT NOT NULL,
    "new_url" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "steam_link_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_flags" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "user_ids" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'open',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_audit_log" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "details" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_mail_log" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ok" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "campaign_mail_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "campaigns_slug_key" ON "campaigns"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_outcomes_campaign_id_position_key" ON "campaign_outcomes"("campaign_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_tiers_campaign_id_threshold_key" ON "campaign_tiers"("campaign_id", "threshold");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_participants_campaign_id_user_id_key" ON "campaign_participants"("campaign_id", "user_id");

-- CreateIndex
CREATE INDEX "idx_campaign_participants_campaign_steam" ON "campaign_participants"("campaign_id", "steam_key");

-- CreateIndex
CREATE INDEX "idx_campaign_plays_campaign_user_day" ON "campaign_plays"("campaign_id", "user_id", "day");

-- CreateIndex
CREATE INDEX "idx_campaign_claims_campaign_status" ON "campaign_claims"("campaign_id", "status");

-- CreateIndex
CREATE INDEX "idx_campaign_claims_campaign_user" ON "campaign_claims"("campaign_id", "user_id");

-- CreateIndex
CREATE INDEX "idx_steam_changes_campaign_status" ON "steam_link_change_requests"("campaign_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_flags_campaign_id_kind_key_key" ON "campaign_flags"("campaign_id", "kind", "key");

-- CreateIndex
CREATE INDEX "idx_campaign_audit_campaign_created" ON "campaign_audit_log"("campaign_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_mail_log_campaign_id_kind_key_key" ON "campaign_mail_log"("campaign_id", "kind", "key");

-- AddForeignKey
ALTER TABLE "campaign_outcomes" ADD CONSTRAINT "campaign_outcomes_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "campaign_tiers" ADD CONSTRAINT "campaign_tiers_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "campaign_participants" ADD CONSTRAINT "campaign_participants_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "campaign_participants" ADD CONSTRAINT "campaign_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "campaign_plays" ADD CONSTRAINT "campaign_plays_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "campaign_plays" ADD CONSTRAINT "campaign_plays_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "campaign_plays" ADD CONSTRAINT "campaign_plays_outcome_id_fkey" FOREIGN KEY ("outcome_id") REFERENCES "campaign_outcomes"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "campaign_claims" ADD CONSTRAINT "campaign_claims_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "campaign_claims" ADD CONSTRAINT "campaign_claims_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "campaign_claims" ADD CONSTRAINT "campaign_claims_tier_id_fkey" FOREIGN KEY ("tier_id") REFERENCES "campaign_tiers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "steam_link_change_requests" ADD CONSTRAINT "steam_link_change_requests_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "steam_link_change_requests" ADD CONSTRAINT "steam_link_change_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "campaign_flags" ADD CONSTRAINT "campaign_flags_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "campaign_audit_log" ADD CONSTRAINT "campaign_audit_log_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "campaign_mail_log" ADD CONSTRAINT "campaign_mail_log_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- Seed the Winter Sale 2026 wheel campaign (agreed values; see specs/013-winter-sale-wheel).
-- Times are UTC; Moscow is UTC+3. Admin can still edit these until play_starts_at.
INSERT INTO "campaigns" ("id", "slug", "mechanic", "play_starts_at", "play_ends_at", "lock_at", "choice_deadline_at", "repick_deadline_at", "sale_ends_at", "account_cutoff_at", "gifting_steam_url", "grand_prize_cap_cents")
VALUES (gen_random_uuid()::text, 'winter-2026', 'wheel',
  '2026-12-16 21:00:00', '2027-01-02 21:00:00', '2027-01-02 21:00:00',
  '2027-01-03 09:00:00', '2027-01-04 15:00:00', '2027-01-04 18:00:00',
  '2026-11-30 21:00:00', '', 10000);

INSERT INTO "campaign_outcomes" ("id", "campaign_id", "position", "kind", "points", "weight", "label", "is_jackpot")
SELECT gen_random_uuid()::text, c.id, o.position, 'points', o.points, o.weight, o.label, o.is_jackpot
FROM "campaigns" c
CROSS JOIN (VALUES
  (0, 10, 291, '+10', false),
  (1, 20, 250, '+20', false),
  (2, 30, 180, '+30', false),
  (3, 50, 120, '+50', false),
  (4, 75, 80, '+75', false),
  (5, 100, 50, '+100', false),
  (6, 200, 20, '+200', false),
  (7, 500, 7, 'Джекпот', true),
  (8, 1000, 2, 'Суперджекпот', true)
) AS o(position, points, weight, label, is_jackpot)
WHERE c.slug = 'winter-2026';

INSERT INTO "campaign_tiers" ("id", "campaign_id", "threshold", "cap_cents", "label")
SELECT gen_random_uuid()::text, c.id, t.threshold, t.cap_cents, t.label
FROM "campaigns" c
CROSS JOIN (VALUES
  (300, 500, 'Игра из списка желаемого до 5 €'),
  (500, 1500, 'Игра из списка желаемого до 15 €'),
  (1100, 3000, 'Игра из списка желаемого до 30 €')
) AS t(threshold, cap_cents, label)
WHERE c.slug = 'winter-2026';
