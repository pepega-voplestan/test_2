import React, { useEffect, useState } from "react";
import { ApiClient, useNotice } from "adminjs";
import { Box, Button, Text } from "@adminjs/design-system";

/* «Очередь призов»: open awards, highest cap first, with per-row actions. The admin checks prices in Steam (FR-037). */

const api = new ApiClient();

const STATUS = { pending_choice: "Ждёт выбора", chosen: "Игра выбрана", rejected: "Отклонён" };
const STATUS_COLOR = { pending_choice: "#8a8a94", chosen: "#1a7f37", rejected: "#c2410c" };

const cell = { padding: "8px", borderBottom: "1px solid #eee", fontSize: 13, verticalAlign: "top" };
const nowrap = { ...cell, whiteSpace: "nowrap" };
// "store.steampowered.com/app/620/" → "620", "steamcommunity.com/profiles/7656…" → "7656…": the column only has to tell rows apart.
const shortLink = (url) => url.replace(/\/+$/, "").split("/").pop();
const awardUrl = (id, action) => `/admin/resources/EventAward/records/${id}/${action}`;
// The award forms return here after saving.
const formUrl = (id, action) => `${awardUrl(id, action)}?back=${encodeURIComponent(window.location.pathname)}`;

const EventQueue = ({ record, resource, action }) => {
  const [rows, setRows] = useState(null);
  const [hint, setHint] = useState("");
  const [busy, setBusy] = useState(null);
  const addNotice = useNotice();

  const load = () =>
    api.recordAction({ resourceId: resource.id, recordId: record.id, actionName: action.name, method: "get" })
      .then((res) => {
        setRows(res.data.queue ?? []);
        setHint(res.data.hint ?? "");
      });

  useEffect(() => { load(); }, [record.id]);

  const deliver = async (row) => {
    if (!window.confirm(`Отметить подарок для ${row.username} как отправленный?`)) return;
    setBusy(row.id);
    try {
      const res = await api.recordAction({ resourceId: "EventAward", recordId: row.id, actionName: "deliver", method: "post" });
      if (res.data.notice) addNotice(res.data.notice);
      await load();
    } finally {
      setBusy(null);
    }
  };

  if (!rows) return <Box p="xl"><Text>Загрузка…</Text></Box>;
  const counts = rows.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {});
  return (
    <Box p="xl" bg="white">
      {rows.length === 0 ? (
        <Text>Все призы выданы или аннулированы.</Text>
      ) : (
        <>
          <Text mb="lg" color="grey60">
            {Object.entries(counts).map(([s, n]) => `${STATUS[s] ?? s}: ${n}`).join(" · ")}.
            {" "}{hint}. Имя участника открывает приз.
          </Text>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {["Участник", "Награда", "Игра", "Профиль Steam", "Статус", "Действия"].map((h) => (
                    <th key={h} style={{ ...cell, textAlign: "left", fontWeight: 600 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td style={cell}><a href={awardUrl(r.id, "show")} title="Открыть приз">{r.username}</a></td>
                    <td style={cell}>{r.reward_label}</td>
                    <td style={cell}>{r.game_url ? <a href={r.game_url} target="_blank" rel="noreferrer" title={r.game_url}>Игра {shortLink(r.game_url)}</a> : "—"}</td>
                    <td style={cell}>{r.steam_url ? <a href={r.steam_url} target="_blank" rel="noreferrer" title={r.steam_url}>{shortLink(r.steam_url)}</a> : "—"}</td>
                    <td style={{ ...nowrap, color: STATUS_COLOR[r.status] }}>
                      {STATUS[r.status] ?? r.status}
                      {r.reason && <div style={{ whiteSpace: "normal", minWidth: 160, color: "#555", marginTop: 2 }}>{r.reason}</div>}
                    </td>
                    <td style={nowrap}>
                      <Box flex flexDirection="row" style={{ gap: 6 }}>
                        {r.status === "chosen" && (
                          <Button size="sm" variant="contained" disabled={busy === r.id} onClick={() => deliver(r)}>Подарено</Button>
                        )}
                        {r.status === "chosen" && (
                          <Button size="sm" variant="outlined" as="a" href={formUrl(r.id, "reject")}>Отклонить</Button>
                        )}
                        <Button size="sm" variant="outlined" color="danger" as="a" href={formUrl(r.id, "forfeit")}>Аннулировать</Button>
                      </Box>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Box>
  );
};

export default EventQueue;
