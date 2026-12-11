import React from "react";
import { Box, H4, Text, Link } from "@adminjs/design-system";

const CLAIMS = "/admin/resources/CampaignClaim";

const fmt = (d) => new Date(d).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) + " МСК";

function untilText(iso, now = Date.now()) {
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return "прошло";
  const h = Math.floor(ms / 3600e3);
  return h >= 48 ? `через ${Math.floor(h / 24)} дн.` : h >= 1 ? `через ${h} ч` : `через ${Math.ceil(ms / 60e3)} мин`;
}

const PHASE = { before: "ещё не началась", playing: "идут вращения", locked: "уровни зафиксированы — время вручать", closed: "завершена" };

const Tile = ({ label, value, href, hint }) => {
  const hot = Number(value) > 0;
  return (
    <Box
      variant="card"
      p="lg"
      style={{ minWidth: 170, flex: "1 1 170px", borderLeft: `4px solid ${hot ? "#e11d48" : "#16a34a"}` }}
    >
      <Text style={{ fontSize: 26, fontWeight: 700 }}>{value}</Text>
      <Text mt="sm">{href ? <Link href={href}>{label}</Link> : label}</Text>
      {hint && <Text color="grey60" style={{ fontSize: 12 }}>{hint}</Text>}
    </Box>
  );
};

/** «Главное сейчас»: what the admin has to act on, with deadlines. Shared by the overview page and the dashboard. */
const CampaignSummary = ({ data, showLink = false }) => {
  if (!data?.campaign || !data.attention) return null;
  const { campaign: c, attention: a } = data;
  const deadlines = [
    ["Фиксация уровней", c.lockAt],
    ["Дедлайн выбора игры", c.choiceDeadlineAt],
    ["Конец распродажи", c.saleEndsAt],
  ];
  return (
    <Box mb="xl">
      <H4 mb="sm">Зимнее колесо — главное сейчас</H4>
      <Text color="grey60" mb="lg">
        Кампания {c.slug}: {PHASE[c.phase] ?? c.phase}.{" "}
        {deadlines.map(([label, iso]) => `${label}: ${fmt(iso)} (${untilText(iso)})`).join(" · ")}
      </Text>
      <Box flex flexWrap="wrap" style={{ gap: 12 }} mb="lg">
        <Tile label="Отправить подарки" value={a.toGift} hint={`на сумму до ${Math.round(a.toGiftEur)} €`} href={`${CLAIMS}?filters.status=locked`} />
        <Tile label="Игроков без выбранной игры" value={a.noGame} href={CLAIMS} />
        <Tile label="Цена не проверена" value={a.priceUnchecked} hint="«Проверить цены у всех» в заявках" href={CLAIMS} />
        <Tile label="Цена выше лимита" value={a.overCap} href={CLAIMS} />
        <Tile label="Проверить профиль Steam" value={a.profileChecks} hint="подарки 30 € и главный приз" href={CLAIMS} />
        <Tile label="Запросы смены Steam" value={data.pendingSteam} href="/admin/resources/SteamLinkChangeRequest?filters.status=pending" />
        <Tile label="Подозрения на мультиаккаунты" value={data.openFlags} href="/admin/resources/CampaignFlag?filters.status=open" />
      </Box>
      {data.top5?.length > 0 && (
        <Text color="grey60">
          Топ-5: {data.top5.map((r, i) => `${i + 1}. ${r.username} (${r.points})`).join(" · ")}
        </Text>
      )}
      {showLink && (
        <Text mt="sm">
          <Link href="/admin/pages/campaigns">Полный обзор колеса →</Link>
        </Text>
      )}
    </Box>
  );
};

export default CampaignSummary;
