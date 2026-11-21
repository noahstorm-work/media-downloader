import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import "./lib/i18n";
import { AppProviders } from "@/components/providers/AppProviders";
import App from "./App";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppProviders>
      <App />
    </AppProviders>
  </React.StrictMode>,
);
