import React, { useEffect, useState } from "react";
import { ApiClient, useNotice } from "adminjs";
import { Box, H4, Text, Button, Label, Input } from "@adminjs/design-system";
import { toMskInput, fromMskInput } from "./admin-msk-time.js";

/*
 * «Настроить» (R11), before and after the start. Draws every section from the descriptors
 * the action returns, so a new mechanic brings its own form and needs no change here.
 * After the start the rules are read-only except the mechanic's `editableAfterStart` keys;
 * the server enforces the same.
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
const toMoney = (minor) => (minor == null ? "" : minor / 100);
const fromMoney = (v) => (v === "" || v == null ? null : Math.round(Number(v) * 100));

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
      control = <Input type="datetime-local" value={toMskInput(value)} onChange={(e) => onChange(fromMskInput(e.target.value))} {...common} />;
      break;
    default:
      control = <Input value={value ?? ""} onChange={(e) => onChange(field.nullable && e.target.value === "" ? null : e.target.value)} {...common} />;
  }
  return (
    <Box mb="lg">
      <Label>{field.label}{field.type === "datetime" && field.label ? " (МСК)" : ""}</Label>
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
        <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked ? null : undefined)} /> {field.label}{field.type === "datetime" ? " (МСК)" : ""}
      </Label>
      {on && <Field field={{ ...field, label: "" }} value={group[field.key]} onChange={onChange} disabled={disabled} errors={errors} path={path} />}
      {!on && <ErrorText errors={errors} path={path} />}
    </Box>
  );
}

/**
 * One cell of a rows field. `money` edits a minor-unit value in whole units; `oneOf` picks
 * which one of several keys the row has (e.g. a reward by points or by place) and its value.
 */
function Cell({ column, row, disabled, onChange }) {
  const set = (key, v) => onChange({ ...row, [key]: v });
  switch (column.type) {
    case "checkbox":
      return <input type="checkbox" checked={Boolean(row[column.key])} disabled={disabled} onChange={(e) => set(column.key, e.target.checked)} />;
    case "number":
      return <Input type="number" min={column.min} value={row[column.key] ?? ""} disabled={disabled} onChange={(e) => set(column.key, num(e.target.value))} />;
    case "money":
      return <Input type="number" step="0.01" min="0" value={toMoney(row[column.key])} disabled={disabled} onChange={(e) => set(column.key, fromMoney(e.target.value))} />;
    case "oneOf": {
      const current = column.options.find((o) => row[o.key] != null) ?? column.options[0];
      const pick = (key) => {
        const next = { ...row };
        for (const o of column.options) delete next[o.key];
        next[key] = row[current.key] ?? 1;
        onChange(next);
      };
      return (
        <Box flex style={{ gap: 6 }}>
          <select value={current.key} disabled={disabled} onChange={(e) => pick(e.target.value)} style={{ ...selectStyle, width: "auto" }}>
            {column.options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
          <Input type="number" min={1} value={row[current.key] ?? ""} disabled={disabled} onChange={(e) => set(current.key, num(e.target.value))} style={{ width: 100 }} />
        </Box>
      );
    }
    default:
      return <Input value={row[column.key] ?? ""} disabled={disabled} onChange={(e) => set(column.key, e.target.value)} />;
  }
}

function RowsField({ field, rows, onChange, disabled, errors, path }) {
  const total = (rows ?? []).reduce((s, r) => s + (Number(r[field.showChance]) || 0), 0);
  return (
    <Box mb="lg">
      <Label>{field.label}</Label>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            {field.columns.map((c) => <th key={c.key ?? c.label} style={{ textAlign: "left", fontSize: 12, padding: 4 }}>{c.label}</th>)}
            {field.showChance && <th style={{ textAlign: "right", fontSize: 12, padding: 4 }}>Шанс</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {(rows ?? []).map((row, i) => (
            <tr key={i}>
              {field.columns.map((c) => (
                <td key={c.key ?? c.label} style={{ padding: 4 }}>
                  <Cell column={c} row={row} disabled={disabled} onChange={(next) => onChange(rows.map((r, j) => (j === i ? next : r)))} />
                  {(c.key ? [c.key] : c.options.map((o) => o.key)).map((k) => <ErrorText key={k} errors={errors} path={`${path}.${i}.${k}`} />)}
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
  const ruleDisabled = (key) => state.started && !state.editableAfterStart.includes(key.split(".")[0]);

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
          Событие уже началось: правила и награды менять нельзя, кроме размера списка лучших.
          Условия участия и профиль для подарков можно менять.
        </Text>
      )}

      {sectionBox(state.mechanicForm.section, state.mechanicForm.fields.map((f) =>
        f.type === "rows" ? (
          <RowsField key={f.key} field={f} rows={getAt(values.game_config, f.key)} disabled={ruleDisabled(f.key)} errors={errors} path={`game_config.${f.key}`}
            onChange={(rows) => setValues({ ...values, game_config: setAt(values.game_config, f.key, rows) })} />
        ) : (
          <Field key={f.key} field={f} value={getAt(values.game_config, f.key)} disabled={ruleDisabled(f.key)} errors={errors} path={`game_config.${f.key}`}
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
