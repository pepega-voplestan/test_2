/**
 * Admin dates are entered and shown in Moscow time and stored as UTC instants (FR-014).
 * Plain functions, shared by the AdminJS components and their tests.
 */
const ZONE = "Europe/Moscow";

const parts = (date) => Object.fromEntries(
  new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(date).filter((p) => p.type !== "literal").map((p) => [p.type, p.value]),
);

/** ISO instant → `YYYY-MM-DDTHH:mm` Moscow wall time, for `<input type="datetime-local">`. */
export function toMskInput(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = parts(d);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** `YYYY-MM-DDTHH:mm` Moscow wall time → ISO instant (UTC), or null. */
export function fromMskInput(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value ?? "");
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  // The zone's offset at that moment, read back through Intl rather than hardcoded.
  const p = parts(new Date(wall));
  const offset = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - wall;
  return new Date(wall - offset).toISOString();
}

/** A stored instant as «16.12.2026, 12:00 (МСК)». */
export function formatMsk(iso) {
  if (!iso) return "";
  const p = parts(new Date(iso));
  return `${p.day}.${p.month}.${p.year}, ${p.hour}:${p.minute} (МСК)`;
}
