import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./App";
import { Preview } from "./Preview";

const preview = new URLSearchParams(location.search).get("preview");
createRoot(document.getElementById("root")!).render(<StrictMode>{preview ? <Preview path={preview} /> : <App />}</StrictMode>);
