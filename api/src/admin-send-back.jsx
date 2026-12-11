import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiClient, useNotice } from "adminjs";
import { Box, Button, FormGroup, H4, Label, Text, TextArea } from "@adminjs/design-system";

const api = new ApiClient();

/** «Вернуть на перевыбор»: the reason is typed here and shown to the player on the wheel page. */
const SendBackForm = ({ record, resource, action }) => {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const addNotice = useNotice();
  const navigate = useNavigate();

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      // Multipart, as AdminJS's own forms send: the app's global JSON parser would consume a JSON body
      // before the admin router, which AdminJS refuses.
      const data = new FormData();
      data.set("reason", reason);
      const res = await api.recordAction({ resourceId: resource.id, recordId: record.id, actionName: action.name, data });
      if (res.data.notice) addNotice(res.data.notice);
      if (res.data.notice?.type === "success" && res.data.redirectUrl) navigate(res.data.redirectUrl);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box as="form" onSubmit={submit} variant="card" p="xl" style={{ maxWidth: 640 }}>
      <H4 mb="default">Попросить игрока выбрать другую игру</H4>
      <Text mb="lg" color="grey60">
        Заявка получит статус «Ждёт новую игру». Игрок получит уведомление и увидит причину на странице колеса,
        а затем сможет указать другую игру до срока перевыбора. Если уровни уже зафиксированы, после выбора
        заявка снова станет «Зафиксирована».
      </Text>
      <FormGroup>
        <Label required>Причина (её увидит игрок)</Label>
        <TextArea
          width="100%"
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Например: игра стоит дороже 15 € в евро-регионе Steam"
        />
      </FormGroup>
      <Button type="submit" variant="contained" disabled={busy || !reason.trim()}>
        {busy ? "Отправка…" : "Вернуть на перевыбор"}
      </Button>
    </Box>
  );
};

export default SendBackForm;
