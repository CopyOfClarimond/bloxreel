export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
// Landing page without the pinned story: tablets and low screens. globals.css repeats both queries, keep them equal.
export const FLOW_QUERY = "(max-height: 599px) and (orientation: landscape), (min-width: 768px) and (max-width: 1023px)";
export const LIST_QUERY = `(prefers-reduced-motion: reduce), ${FLOW_QUERY}`;
