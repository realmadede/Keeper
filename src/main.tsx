import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { notifyOtaAppReady } from "./lib/appUpdater";
import { applyFontScale } from "./lib/fontScale";
import { applyTheme } from "./lib/theme";

applyTheme();
applyFontScale();
notifyOtaAppReady();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
