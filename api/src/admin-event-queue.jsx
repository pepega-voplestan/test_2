import React, { useEffect, useState } from "react";
import { ApiClient, useNotice } from "adminjs";
import { Box, Button, Text } from "@adminjs/design-system";

/* «Очередь призов»: undelivered awards, highest cap first, with the review markers and per-row actions. */

const api = new ApiClient();

const STATUS = { pending_choice: "Ждёт выбора", chosen: "Игра выбрана", rejected: "Отклонён" };
const STATUS_COLOR = { pending_choice: "#8a8a94", chosen: "#1a7f37", rejected: "#c2410c" };

const cell = { padding: "8px", borderBottom: "1px solid #eee", fontSize: 13, verticalAlign: "top" };
const nowrap = { ...cell, whiteSpace: "nowrap" };
// "steamcommunity.com/id/name" → "name": the column only has to tell profiles apart.
const shortProfile = (url) => url.replace(/\/+$/, "").split("/").pop();
const awardUrl = (id, action) => `/admin/resources/EventAward/records/${id}/${action}`;
// The award forms return here after saving.
const formUrl = (id, action) => `${awardUrl(id, action)}?back=${encodeURIComponent(window.location.pathname)}`;

const EventQueue = ({ record, resource, action }) => {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(null);
  const addNotice = useNotice();

  const load = () =>
    api.recordAction({ resourceId: resource.id, recordId: record.id, actionName: action.name, method: "get" })
      .then((res) => setRows(res.data.queue ?? []));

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
            {" "}«Подарено» доступно, когда игра выбрана. Перед отправкой проверьте текущую цену в Steam. Имя участника открывает приз.
          </Text>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {["Участник", "Приз", "Игра", "Цена при выборе", "Профиль Steam", "Статус", "Действия"].map((h) => (
                    <th key={h} style={{ ...cell, textAlign: "left", fontWeight: 600 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td style={cell}><a href={awardUrl(r.id, "show")} title="Открыть приз">{r.username}</a></td>
                    <td style={cell}>{r.prize_label}</td>
                    <td style={cell}>{r.game_url ? <a href={r.game_url} target="_blank" rel="noreferrer">{r.game}</a> : "—"}</td>
                    <td style={cell}>{r.price || "—"}</td>
                    <td style={cell}>{r.target_url ? <a href={r.target_url} target="_blank" rel="noreferrer" title={r.target_url}>{shortProfile(r.target_url)}</a> : "—"}</td>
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
