"use client";

import { useLayoutEffect } from "react";

// Preview switch (?look=...): delete with app/looks.css once one look is picked.
export default function Look() {
  useLayoutEffect(() => {
    const look = new URLSearchParams(location.search).get("look");
    if (!look || !["sky", "white", "forest", "yellow", "mix"].includes(look)) return;
    document.documentElement.dataset.look = look;
    return () => void delete document.documentElement.dataset.look;
  }, []);
  return null;
}
