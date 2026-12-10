import type { Metadata } from "next";
import SocialsClient from "./SocialsClient";

export const metadata: Metadata = { title: "Socials" };

export default function SocialsPage() {
  return <SocialsClient />;
}
