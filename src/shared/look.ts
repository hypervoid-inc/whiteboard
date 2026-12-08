export const LOOK_TINTS = ["blue", "sea", "mint", "lemon", "peach", "rose", "stone"] as const;
export const LOOK_EYES = ["dot", "tall", "wide", "smile", "wink"] as const;
export const LOOK_MOUTHS = ["smile", "flat", "w", "oh", "grin"] as const;

export type LookTint = (typeof LOOK_TINTS)[number];
export type LookEyes = (typeof LOOK_EYES)[number];
export type LookMouth = (typeof LOOK_MOUTHS)[number];

// WHY: a face, not initials: a tint, a pair of eyes and a mouth. People are round with round features and agents are square with square ones, the same rule the logo is drawn by
export interface Look {
  tint: LookTint;
  eyes: LookEyes;
  mouth: LookMouth;
}

const has = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === "string" && list.some((one) => one === value);

export function validLook(value: unknown): Look | null {
  if (typeof value !== "object" || value === null) return null;
  const { tint, eyes, mouth } = value as Record<string, unknown>;
  return has(LOOK_TINTS, tint) && has(LOOK_EYES, eyes) && has(LOOK_MOUTHS, mouth) ? { tint, eyes, mouth } : null;
}

const pick = <T>(list: readonly T[], seed: number): T => list[Math.abs(seed) % list.length]!;

export function randomLook(tint?: LookTint): Look {
  const [a, b, c] = crypto.getRandomValues(new Uint8Array(3));
  return { tint: tint ?? pick(LOOK_TINTS, a!), eyes: pick(LOOK_EYES, b!), mouth: pick(LOOK_MOUTHS, c!) };
}

// WHY: someone with no saved face still always shows the same one
export function lookFor(id: string): Look {
  let seed = 7;
  for (const char of id) seed = (seed * 31 + char.charCodeAt(0)) | 0;
  return { tint: pick(LOOK_TINTS, seed), eyes: pick(LOOK_EYES, seed >> 5), mouth: pick(LOOK_MOUTHS, seed >> 11) };
}
