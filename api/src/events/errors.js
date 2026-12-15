/** A refusal the route turns into `status` + `{ error, ...extra }`. Every message is Russian. */
export class EventError extends Error {
  constructor(status, error, extra = {}) {
    super(error);
    this.status = status;
    this.extra = extra;
  }
}

/** "5 ч 3 мин" / "12 мин" / "меньше минуты": abbreviations avoid plural forms. */
export function formatWait(ms) {
  const minutes = Math.ceil(ms / 60000);
  if (minutes < 1) return "меньше минуты";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} мин`;
  return m === 0 ? `${h} ч` : `${h} ч ${m} мин`;
}

/** Russian plural: forms are [one, few, many] (1 очко, 2 очка, 5 очков). */
export function plural(n, [one, few, many]) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export const POINT_FORMS = ["очко", "очка", "очков"];
