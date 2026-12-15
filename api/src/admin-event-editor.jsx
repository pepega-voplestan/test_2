import React, { useEffect, useState } from "react";
import { ApiClient, useNotice } from "adminjs";
import { Box, H4, Text, Button, Label, Input } from "@adminjs/design-system";

/*
 * «Настроить» (R11), before and after the start. Draws every section from the descriptors
 * the action returns, so a new mechanic brings its own form and needs no change here.
 * After the start the rules are read-only and the server enforces the prize limits.
 */

const api = new ApiClient();

const selectStyle = { width: "100%", padding: 8, fontFamily: "inherit", fontSize: 14 };
// Keeps «Сохранить» in reach on a long form; AdminJS scrolls an inner panel, so sticky works inside it.
const saveBar = {
  position: "sticky", bottom: 0, zIndex: 5, background: "#fff", padding: "12px 16px",
  margin: "0 -16px", borderTop: "1px solid #e5e5ea", boxShadow: "0 -4px 12px rgba(0,0,0,0.06)",
};

const getAt = (obj, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
function setAt(obj, path, value) {
  const keys = path.split(".");
  const copy = Array.isArray(obj) ? [...obj] : { ...obj };
  let cur = copy;
  keys.forEach((k, i) => {
    if (i === keys.length - 1) cur[k] = value;
    else {
      cur[k] = Array.isArray(cur[k]) ? [...cur[k]] : { ...(cur[k] ?? {}) };
      cur = cur[k];
    }
  });
  return copy;
}

const num = (v) => (v === "" || v == null ? null : Number(v));
const toLocalInput = (iso) => (iso ? new Date(iso).toISOString().slice(0, 16) : "");
const fromLocalInput = (v) => (v ? new Date(`${v}:00Z`).toISOString() : null);

const ErrorText = ({ errors, path }) => (errors[path] ? <Text color="error" mt="sm" style={{ fontSize: 12 }}>{errors[path]}</Text> : null);

function Field({ field, value, onChange, disabled, errors, path }) {
  const common = { disabled, style: { width: "100%" } };
  let control;
  switch (field.type) {
    case "checkbox":
      control = <input type="checkbox" checked={Boolean(value)} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />;
      break;
    case "number":
      control = <Input type="number" min={field.min} max={field.max} value={value ?? ""} onChange={(e) => onChange(num(e.target.value))} {...common} />;
      break;
    case "select":
      control = (
        <select value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value)} style={selectStyle}>
          {field.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
      break;
    case "datetime":
      control = <Input type="datetime-local" value={toLocalInput(value)} onChange={(e) => onChange(fromLocalInput(e.target.value))} {...common} />;
      break;
    default:
      control = <Input value={value ?? ""} onChange={(e) => onChange(field.nullable && e.target.value === "" ? null : e.target.value)} {...common} />;
  }
  return (
    <Box mb="lg">
      <Label>{field.label}</Label>
      {control}
      <ErrorText errors={errors} path={path} />
    </Box>
  );
}

/** An eligibility condition: absent = off, null = on but not set yet (blocks setting a start). */
function OptionalField({ field, group, onChange, disabled, errors, path }) {
  const on = field.key in group;
  return (
    <Box mb="lg">
      <Label>
        <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked ? null : undefined)} /> {field.label}
      </Label>
      {on && <Field field={{ ...field, label: "" }} value={group[field.key]} onChange={onChange} disabled={disabled} errors={errors} path={path} />}
      {!on && <ErrorText errors={errors} path={path} />}
    </Box>
  );
}

function RowsField({ field, rows, onChange, disabled, errors, path }) {
  const total = (rows ?? []).reduce((s, r) => s + (Number(r[field.showChance]) || 0), 0);
  const update = (i, key, v) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: v } : r)));
  return (
    <Box mb="lg">
      <Label>{field.label}</Label>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            {field.columns.map((c) => <th key={c.key} style={{ textAlign: "left", fontSize: 12, padding: 4 }}>{c.label}</th>)}
            {field.showChance && <th style={{ textAlign: "right", fontSize: 12, padding: 4 }}>Шанс</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {(rows ?? []).map((row, i) => (
            <tr key={i}>
              {field.columns.map((c) => (
                <td key={c.key} style={{ padding: 4 }}>
                  {c.type === "checkbox" ? (
                    <input type="checkbox" checked={Boolean(row[c.key])} disabled={disabled} onChange={(e) => update(i, c.key, e.target.checked)} />
                  ) : (
                    <Input type={c.type === "number" ? "number" : "text"} min={c.min} value={row[c.key] ?? ""} disabled={disabled}
                      onChange={(e) => update(i, c.key, c.type === "number" ? num(e.target.value) : e.target.value)} />
                  )}
                  <ErrorText errors={errors} path={`${path}.${i}.${c.key}`} />
                </td>
              ))}
              {field.showChance && (
                <td style={{ textAlign: "right", padding: 4, fontSize: 12 }}>
                  {total > 0 ? `${((Number(row[field.showChance]) || 0) / total * 100).toFixed(2)} %` : "—"}
                </td>
              )}
              <td style={{ padding: 4 }}>
                {!disabled && <Button size="sm" variant="text" type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))}>Удалить</Button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!disabled && <Button size="sm" type="button" mt="default" onClick={() => onChange([...(rows ?? []), { ...field.newRow }])}>Добавить строку</Button>}
      <ErrorText errors={errors} path={path} />
    </Box>
  );
}

const NEW_PRIZE = { kind: "steam_gift", title: "", quantity: null, price_cap_minor: 500, currency: "EUR", award_rule: { type: "milestone", threshold: 300 }, meta: { store_country: "nl" } };

function PrizesSection({ form, prizes, onChange, started, errors }) {
  // After the start a prize can only get a higher cap, more stock or a new title.
  const disabled = started;
  const update = (i, patch) => onChange(prizes.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <Box variant="card" p="lg" mb="xl">
      <H4>{form.section}</H4>
      {prizes.map((p, i) => (
        <Box key={p.id ?? `new-${i}`} mb="lg" p="default" style={{ border: "1px solid #ddd", borderRadius: 6 }}>
          <Box flex style={{ gap: 12, flexWrap: "wrap" }}>
            <Box style={{ flex: "2 1 200px" }}>
              <Label>Название</Label>
              <Input value={p.title} onChange={(e) => update(i, { title: e.target.value })} style={{ width: "100%" }} />
              <ErrorText errors={errors} path={`prizes.${i}.title`} />
            </Box>
            <Box style={{ flex: "1 1 140px" }}>
              <Label>Тип</Label>
              <select value={p.kind} disabled={disabled} onChange={(e) => update(i, { kind: e.target.value })} style={selectStyle}>
                {form.kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
              </select>
            </Box>
            <Box style={{ flex: "1 1 140px" }}>
              <Label>Правило</Label>
              <select value={p.award_rule.type} disabled={disabled} style={selectStyle}
                onChange={(e) => update(i, { award_rule: e.target.value === "top" ? { type: "top", rank: 1 } : { type: "milestone", threshold: 300 } })}>
                <option value="milestone">За порог очков</option>
                <option value="top">За место в конце</option>
              </select>
            </Box>
            <Box style={{ flex: "1 1 100px" }}>
              <Label>{p.award_rule.type === "top" ? "Место" : "Порог, очков"}</Label>
              <Input type="number" disabled={disabled} value={p.award_rule.type === "top" ? p.award_rule.rank : p.award_rule.threshold}
                onChange={(e) => update(i, { award_rule: p.award_rule.type === "top" ? { type: "top", rank: num(e.target.value) } : { type: "milestone", threshold: num(e.target.value) } })} />
              <ErrorText errors={errors} path={`prizes.${i}.award_rule`} />
              <ErrorText errors={errors} path={`prizes.${i}.award_rule.${p.award_rule.type === "top" ? "rank" : "threshold"}`} />
            </Box>
            <Box style={{ flex: "1 1 100px" }}>
              <Label>Лимит цены, {p.currency}</Label>
              <Input type="number" step="0.01" min="0" value={p.price_cap_minor / 100}
                onChange={(e) => update(i, { price_cap_minor: Math.round(Number(e.target.value) * 100) })} />
              <ErrorText errors={errors} path={`prizes.${i}.price_cap_minor`} />
            </Box>
            <Box style={{ flex: "1 1 100px" }}>
              <Label>Количество</Label>
              <Input type="number" min="1" placeholder="без лимита" value={p.quantity ?? ""} onChange={(e) => update(i, { quantity: num(e.target.value) })} />
              <ErrorText errors={errors} path={`prizes.${i}.quantity`} />
            </Box>
            {p.kind === "steam_gift" && (
              <Box style={{ flex: "1 1 160px" }}>
                <Label>Страна магазина</Label>
                <select value={p.meta?.store_country ?? "nl"} disabled={disabled} onChange={(e) => update(i, { meta: { ...p.meta, store_country: e.target.value } })} style={selectStyle}>
                  {form.storeCountries.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </Box>
            )}
          </Box>
          <ErrorText errors={errors} path={`prizes.${i}`} />
          {!disabled && <Button size="sm" variant="text" type="button" onClick={() => onChange(prizes.filter((_, j) => j !== i))}>Убрать приз</Button>}
        </Box>
      ))}
      {Object.entries(errors).filter(([k]) => k.startsWith("prizes.retire.")).map(([k, m]) => <Text key={k} color="error">{m}</Text>)}
      {!disabled && <Button type="button" onClick={() => onChange([...prizes, { ...NEW_PRIZE }])}>Добавить приз</Button>}
    </Box>
  );
}

const EventEditor = (props) => {
  const { record, resource, action } = props;
  const sendNotice = useNotice();
  const [state, setState] = useState(null);
  const [values, setValues] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const load = (data) => {
    setState(data.editor);
    setValues(data.editor.values);
  };

  useEffect(() => {
    api.recordAction({ resourceId: resource.id, recordId: record.id, actionName: action.name, method: "get" }).then((res) => {
      if (res.data.editor) load(res.data);
      else if (res.data.notice) sendNotice(res.data.notice);
    });
  }, [record.id, action.name]);

  if (!state || !values) return <Box p="xl"><Text>Загрузка…</Text></Box>;
  const rulesDisabled = state.started;

  const save = async () => {
    setSaving(true);
    const res = await api.recordAction({
      resourceId: resource.id, recordId: record.id, actionName: action.name, method: "post",
      data: { form: JSON.stringify(values) },
    });
    setSaving(false);
    setErrors(res.data.fieldErrors ?? {});
    if (res.data.notice) sendNotice(res.data.notice);
    if (res.data.editor) load(res.data);
  };

  const sectionBox = (title, children) => (
    <Box key={title} variant="card" p="lg" mb="xl">
      <H4>{title}</H4>
      {children}
    </Box>
  );

  return (
    <Box p="xl">
      {state.started && (
        <Text mb="lg">
          Событие уже началось: правила игры менять нельзя, у призов можно только поднять лимит, добавить количество или поменять название.
          Условия участия, размер топа и профиль для подарков можно менять.
        </Text>
      )}

      {sectionBox(state.mechanicForm.section, state.mechanicForm.fields.map((f) =>
        f.type === "rows" ? (
          <RowsField key={f.key} field={f} rows={getAt(values.game_config, f.key)} disabled={rulesDisabled} errors={errors} path={`game_config.${f.key}`}
            onChange={(rows) => setValues({ ...values, game_config: setAt(values.game_config, f.key, rows) })} />
        ) : (
          <Field key={f.key} field={f} value={getAt(values.game_config, f.key)} disabled={rulesDisabled} errors={errors} path={`game_config.${f.key}`}
            onChange={(v) => setValues({ ...values, game_config: setAt(values.game_config, f.key, v) })} />
        ),
      ))}

      {state.platformForms.map((form) => sectionBox(form.section, form.fields.map((f) => {
        const group = values[form.group] ?? {};
        const path = `${form.group}.${f.key}`;
        const setGroup = (v) => {
          let next = setAt(group, f.key, v);
          if (v === undefined) {
            next = { ...group };
            delete next[f.key];
          }
          setValues({ ...values, [form.group]: next });
        };
        if (f.optional) return <OptionalField key={f.key} field={f} group={group} errors={errors} path={path} onChange={setGroup} />;
        return <Field key={f.key} field={f} value={getAt(group, f.key)} errors={errors} path={path} onChange={setGroup} />;
      })))}

      <PrizesSection form={state.prizeForm} prizes={values.prizes} started={state.started} errors={errors} onChange={(prizes) => setValues({ ...values, prizes })} />

      {Object.keys(errors).length > 0 && (
        <Box variant="card" p="lg" mb="xl">
          <H4>Ошибки</H4>
          {Object.entries(errors).map(([k, m]) => <Text key={k} color="error" style={{ fontSize: 13 }}>{k}: {m}</Text>)}
        </Box>
      )}

      <div style={saveBar}>
        <Button variant="contained" type="button" disabled={saving} onClick={save}>
          {saving ? "Сохраняем…" : "Сохранить"}
        </Button>
      </div>
    </Box>
  );
};

export default EventEditor;
