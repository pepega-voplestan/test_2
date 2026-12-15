import React, { useEffect } from "react";
import { useTranslation } from "adminjs";
import { Box, Label, Text } from "@adminjs/design-system";

/* «Механика»: chosen once, at creation. An event's rules must never change under it (FR-005). */

const selectStyle = {
  width: "100%", padding: "8px 10px", fontSize: 14, borderRadius: 4,
  border: "1px solid #C0C0CA", background: "#fff", color: "#0C1E29", fontFamily: "inherit",
};

const EventMechanicField = ({ property, record, resource, onChange }) => {
  const { translateProperty } = useTranslation();
  const options = property.availableValues ?? [];
  const value = record.params[property.path];
  const isNew = !record.id;

  useEffect(() => {
    // The form only submits what was touched; preselect so a one-option list still saves.
    if (isNew && !value && options.length) onChange(property.path, options[0].value);
  }, [isNew]);

  const label = options.find((o) => o.value === value)?.label ?? value;
  return (
    <Box mb="xl">
      <Label required={isNew}>{translateProperty(property.name, resource.id)}</Label>
      {isNew ? (
        <select style={selectStyle} value={value ?? ""} onChange={(e) => onChange(property.path, e.target.value)}>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : (
        <Text>{label}</Text>
      )}
      <Text variant="sm" color="grey60" mt="sm">
        {isNew ? "Правила хода и подсчёта очков. Изменить после создания нельзя." : "Механику нельзя изменить после создания."}
      </Text>
    </Box>
  );
};

export default EventMechanicField;
