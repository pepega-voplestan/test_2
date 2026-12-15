import steamGift from "./steam-gift.js";

export const prizeKinds = {
  steam_gift: steamGift,
};

export function getPrizeKind(kind) {
  const prizeKind = prizeKinds[kind];
  if (!prizeKind) throw new Error(`Unknown prize kind ${kind}`);
  return prizeKind;
}
