import "katex/dist/katex.min.css"; // Vite bundles the fonts with it, so maths works offline
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { regradePendingAttempts } from "./activities/core/regradePending";
import { installLessonValidator } from "./ipc/gen";
import { getSettings } from "./ipc/settings";
import { installTheme, setThemePreference } from "./theme/theme";
import "./theme/tokens.css";
import "./theme/base.css";

// Before the first render, so the window never paints in the wrong theme; the saved choice follows.
installTheme();
getSettings().then(
  (settings) => {
    setThemePreference(settings["ui.theme"]);
  },
  (error: unknown) => {
    console.error("the theme setting could not be read", error);
  },
);

// Outside any screen: a generation keeps running while the user navigates.
installLessonValidator().catch((error: unknown) => {
  console.error("the lesson validator could not be installed", error);
});

// Teach-back responses stored offline are graded on the first launch with a connection.
regradePendingAttempts().catch((error: unknown) => {
  console.error("pending attempts could not be re-graded", error);
});

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
