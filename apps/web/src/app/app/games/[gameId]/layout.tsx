import type { ReactNode } from "react";
import GameFrame from "@/components/dash/GameFrame";

export default function GameLayout({ children }: { children: ReactNode }) {
  return <GameFrame>{children}</GameFrame>;
}
