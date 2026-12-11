import { describe, it, expect } from "vitest";
import { pluralPoints } from "../../utils/plural";

describe("pluralPoints", () => {
  it.each([
    [1, "1 очко"],
    [2, "2 очка"],
    [5, "5 очков"],
    [11, "11 очков"],
    [21, "21 очко"],
    [22, "22 очка"],
    [25, "25 очков"],
    [111, "111 очков"],
    [1100, "1100 очков"],
  ])("%i → %s", (n, expected) => {
    expect(pluralPoints(n)).toBe(expected);
  });
});
