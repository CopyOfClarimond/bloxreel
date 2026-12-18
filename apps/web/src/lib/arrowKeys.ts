import type { KeyboardEvent } from "react";

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** onKeyDown for a radiogroup or tablist made of buttons: arrow keys move to the next one and pick it, like native radios. */
export function arrowKeys(e: KeyboardEvent<HTMLElement>) {
  const d = STEP[e.key];
  if (!d) return;
  const els = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled), [role="tab"]:not(:disabled)')];
  const i = els.indexOf(document.activeElement as HTMLElement);
  if (i < 0) return;
  e.preventDefault();
  const next = els[(i + d + els.length) % els.length]!;
  next.focus();
  next.click();
}
