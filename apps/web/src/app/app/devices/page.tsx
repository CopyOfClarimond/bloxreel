import type { Metadata } from "next";
import DevicesClient from "./DevicesClient";

export const metadata: Metadata = { title: "Devices" };

export default function DevicesPage() {
  return <DevicesClient />;
}
