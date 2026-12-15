import React, { useState } from "react";
import { ApiClient, useNotice } from "adminjs";
import { Box, Text, Button, Label, Input } from "@adminjs/design-system";

/* The small forms of the award actions: reject, forfeit, change the Steam profile. */

const api = new ApiClient();

const FORMS = {
  reject: {
    title: "Отклонить выбор",
    hint: "Участник сможет выбрать другую игру до «Получить приз до». Причину он увидит в уведомлении.",
    fields: [{ key: "reason", label: "Причина", type: "text" }],
    submit: "Отклонить",
  },
  forfeit: {
    title: "Аннулировать приз",
    hint: "Приз никому не перейдёт, его количество вернётся. Участник получит уведомление с причиной.",
    fields: [{ key: "reason", label: "Причина", type: "text" }],
    submit: "Аннулировать",
  },
  changeSteamProfile: {
    title: "Сменить профиль Steam",
    hint: "Ссылка вида steamcommunity.com/profiles/7656119…. Новый профиль запишется в участника и во все его невыданные призы.",
    fields: [{ key: "steam_url", label: "Ссылка на профиль Steam", type: "text" }],
    submit: "Сменить",
  },
};

/** Where to go after saving: `?back=` from the queue, else the record. Only admin paths, never an open redirect. */
function returnUrl(resourceId, recordId) {
  const back = new URLSearchParams(window.location.search).get("back");
  return back && back.startsWith("/admin/") ? back : `/admin/resources/${resourceId}/records/${recordId}/show`;
}

const EventReasonForm = ({ record, resource, action }) => {
  const form = FORMS[action.name];
  const sendNotice = useNotice();
  const [values, setValues] = useState(() => Object.fromEntries(form.fields.map((f) => [f.key, f.type === "select" ? f.options[0].value : ""])));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    const res = await api.recordAction({ resourceId: resource.id, recordId: record.id, actionName: action.name, method: "post", data: values });
    setSaving(false);
    setErrors(res.data.fieldErrors ?? {});
    if (res.data.notice) sendNotice(res.data.notice);
    if (res.data.done) window.location.href = returnUrl(resource.id, record.id);
  };

  return (
    <Box p="xl" bg="white" as="form" onSubmit={submit} style={{ maxWidth: 640 }}>
      <Text mb="lg">{form.hint}</Text>
      {form.fields.map((f) => (
        <Box key={f.key} mb="lg">
          <Label required>{f.label}</Label>
          {f.type === "select" ? (
            <select value={values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} style={{ width: "100%", padding: 8, fontFamily: "inherit", fontSize: 14 }}>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : (
            <Input value={values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} style={{ width: "100%" }} />
          )}
          {errors[f.key] && <Text color="error" style={{ fontSize: 12 }}>{errors[f.key]}</Text>}
        </Box>
      ))}
      <Box flex flexDirection="row" alignItems="center" style={{ gap: 16 }}>
        <Button variant="contained" type="submit" disabled={saving}>{form.submit}</Button>
        <a href={returnUrl(resource.id, record.id)}>Назад</a>
      </Box>
    </Box>
  );
};

export default EventReasonForm;
