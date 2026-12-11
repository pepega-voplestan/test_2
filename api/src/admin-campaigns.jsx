import React, { useEffect, useState } from "react";
import { ApiClient } from "adminjs";
import { Box, H2, H4, Text, Link } from "@adminjs/design-system";
import CampaignSummary from "./admin-campaign-summary";

const api = new ApiClient();

const STATUS_LABEL = {
  open: "Открыта",
  locked: "Зафиксирована",
  sent_back: "Ждёт новую игру",
  delivered: "Вручена",
  forfeited: "Сгорела",
};

const Stat = ({ label, value }) => (
  <Box variant="card" p="lg" style={{ minWidth: 150, flex: "1 1 0" }}>
    <H2 mb="sm" style={{ fontSize: 28 }}>{value ?? "—"}</H2>
    <Text color="grey60">{label}</Text>
  </Box>
);

const fmtDate = (d) => (d ? new Date(d).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }) + " МСК" : "—");

const CampaignOverview = () => {
  const [data, setData] = useState(null);

  useEffect(() => {
    api.getPage({ pageName: "campaigns" }).then((res) => setData(res.data)).catch(() => setData({ error: "Не удалось загрузить обзор" }));
  }, []);

  if (!data) return <Box p="xl"><Text>Загрузка…</Text></Box>;
  if (data.error) return <Box p="xl"><Text color="error">{data.error}</Text></Box>;
  if (!data.campaign) return <Box p="xl"><Text>Событие не настроено</Text></Box>;

  return (
    <Box p="xl">
      <H2>Зимнее колесо — {data.campaign.slug}</H2>
      <Text color="grey60" mb="lg">
        Старт: {fmtDate(data.campaign.playStartsAt)} · Конец распродажи: {fmtDate(data.campaign.saleEndsAt)} ·
        {" "}Уровни зафиксированы: {data.campaign.lockedAt ? fmtDate(data.campaign.lockedAt) : "ещё нет"}
      </Text>
      {data.weightsTotal !== 1000 && (
        <Box variant="card" p="lg" mb="lg" style={{ borderLeft: "4px solid #c20012" }}>
          <Text>Сумма весов сегментов — {data.weightsTotal}, а не 1000. Шансы считаются от фактической суммы.</Text>
        </Box>
      )}

      <CampaignSummary data={data} />

      <H4>Статистика</H4>
      <Box flex style={{ gap: 16, flexWrap: "wrap" }} mb="lg">
        <Stat label="Участников" value={data.players} />
        <Stat label="Вращений сегодня" value={data.playsToday} />
        <Stat label="Ожидаемые расходы" value={`${Math.round(data.expectedCostEur)} €`} />
        <Stat label="Джекпотов" value={data.jackpots} />
      </Box>
      <Box mb="xl">
        <Text>Игроков по уровням: {data.perTier.map((t) => `до ${t.capEur} € — ${t.users}`).join(" · ")}</Text>
      </Box>

      <H4>Заявки</H4>
      <Box>
        {Object.keys(STATUS_LABEL).map((status) => (
          <Text key={status}>
            <Link href={`/admin/resources/CampaignClaim?filters.status=${status}`}>
              {STATUS_LABEL[status]}: {data.claims[status] ?? 0}
            </Link>
          </Text>
        ))}
      </Box>
    </Box>
  );
};

export default CampaignOverview;
