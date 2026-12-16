import React from "react";
import { Box, Label, Input, Text } from "@adminjs/design-system";
import { toMskInput, fromMskInput, formatMsk } from "./admin-msk-time.js";

/** An event date field in Moscow time: shows and edits МСК, sends a UTC instant. */
const DateMsk = ({ property, record, onChange, where }) => {
  const value = record.params[property.path];
  if (where !== "edit") return <Text>{formatMsk(value)}</Text>;
  const error = record.errors?.[property.path];
  return (
    <Box mb="xl">
      <Label>{property.label} (МСК)</Label>
      <Input type="datetime-local" value={toMskInput(value)} onChange={(e) => onChange(property.path, fromMskInput(e.target.value) ?? "")} style={{ width: "100%" }} />
      {property.description && <Text style={{ fontSize: 12, color: "#888" }}>{property.description}</Text>}
      {error && <Text color="error" mt="sm" style={{ fontSize: 12 }}>{error.message}</Text>}
    </Box>
  );
};

export default DateMsk;
