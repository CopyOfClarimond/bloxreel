"use client";

import { useSyncExternalStore } from "react";

const mq = () => window.matchMedia("(pointer: coarse)");
const subscribe = (cb: () => void) => {
  const m = mq();
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
// null on the server and during hydration: render a reserved-height shell so nothing shifts.
export const useDevice = () =>
  useSyncExternalStore<"mobile" | "desktop" | null>(subscribe, () => (mq().matches ? "mobile" : "desktop"), () => null);
