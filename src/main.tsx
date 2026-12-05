import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

// The webview handles drops itself (the board collects dropped images). A
// drop anywhere else must never open the file as a page.
for (const type of ["dragover", "drop"] as const) window.addEventListener(type, (e) => e.preventDefault());

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
