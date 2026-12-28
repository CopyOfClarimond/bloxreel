/** Gray pixels of one frame: most of it one flat dark colour = no 3D world was drawn there, only the game's UI. */
export function isFlatDark(px: number[]): boolean {
  const count = new Array<number>(256).fill(0);
  for (const p of px) count[p]!++;
  let level = 0;
  for (let i = 1; i < 256; i++) if (count[i]! > count[level]!) level = i;
  const near = count.slice(Math.max(0, level - 3), level + 4).reduce((a, b) => a + b, 0);
  return level < 48 && near >= px.length * 0.6;
}

/** Every sampled frame is flat dark (and there are enough to judge): a minimized Studio window. */
export const isBlind = (frames: number[][]) => frames.length >= 4 && frames.every(isFlatDark);
