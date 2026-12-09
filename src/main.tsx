import "katex/dist/katex.min.css"; // Vite bundles the fonts with it, so maths works offline
import { StrictMode, type ReactNode } from "react";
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

/**
 * The lab sandbox self-test (`make lab-security`), when a debug build was started for it. The check is a build-time
 * constant, so a release bundle drops this function's body and the self-test chunks with it.
 */
async function selftestPage(): Promise<ReactNode> {
  if (import.meta.env.TAURI_ENV_DEBUG !== "true") return null;
  const { selftestMode } = await import("./ipc/selftest");
  const selftest = await selftestMode();
  if (selftest?.mode !== "lab") return null;
  const { LabSelftest } = await import("./labs/selftest/LabSelftest");
  return <LabSelftest canary={selftest.canary} />;
}

// Teach-back responses stored offline are graded on the first launch with a connection.
regradePendingAttempts().catch((error: unknown) => {
  console.error("pending attempts could not be re-graded", error);
});

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");
const mountPoint = createRoot(root);

selftestPage()
  .catch((error: unknown) => {
    console.error("the self-test could not start", error);
    return null;
  })
  .then((page) => {
    mountPoint.render(
      page ?? (
        <StrictMode>
          <App />
        </StrictMode>
      ),
    );
  })
  .catch((error: unknown) => {
    console.error("the app could not render", error);
  });
