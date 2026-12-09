import { useState } from "react";
import { HashRouter, NavLink, Route, Routes, useNavigate } from "react-router";
import { ShortcutHelp } from "./keyboard/ShortcutHelp";
import { useShortcut } from "./keyboard/useShortcut";
import { Course } from "./screens/Course";
import { Home } from "./screens/Home";
import { Library } from "./screens/Library";
import { Progress } from "./screens/Progress";
import { QuickAnswer } from "./screens/QuickAnswer";
import { Review } from "./screens/Review";
import { Settings } from "./screens/Settings";
import { en } from "./strings/en";

// Only the screens that exist.
const RAIL_ENTRIES = [
  { to: "/", icon: "⌂", label: en.rail.home },
  { to: "/library", icon: "☰", label: en.rail.library },
  { to: "/review", icon: "↻", label: en.rail.review },
  { to: "/progress", icon: "▦", label: en.rail.progress },
  { to: "/settings", icon: "⚙", label: en.rail.settings },
];

/** The application shell: the left rail beside the current screen. */
export function App() {
  // Hash routes: the release build serves files over Tauri's protocol, with no server fallback.
  return (
    <HashRouter>
      <div className="app">
        <LeftRail />
        <div className="screen">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/library" element={<Library />} />
            <Route path="/review" element={<Review />} />
            <Route path="/progress" element={<Progress />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/course/:courseId/:lessonId?" element={<Course />} />
            <Route path="/answer/:courseId" element={<QuickAnswer />} />
          </Routes>
        </div>
      </div>
      <AppShortcuts />
    </HashRouter>
  );
}

/** The shortcuts that work on every screen. */
function AppShortcuts() {
  const navigate = useNavigate();
  const [helpOpen, setHelpOpen] = useState(false);

  useShortcut("help", () => {
    setHelpOpen(true);
  });
  // The state is new on every press; Home focuses its query box when it changes.
  useShortcut("focus-query", () => void navigate("/", { state: { focusQuery: Date.now() } }));

  // The press is prevented, which keeps the webview from reloading.
  useShortcut("open-review", () => void navigate("/review"));

  return (
    helpOpen && (
      <ShortcutHelp
        onClose={() => {
          setHelpOpen(false);
        }}
      />
    )
  );
}

function LeftRail() {
  return (
    <nav className="rail" aria-label={en.rail.label}>
      <ul>
        {RAIL_ENTRIES.map(({ to, icon, label }) => (
          <li key={to}>
            {/* The word carries the meaning; the icon only repeats it. */}
            <NavLink to={to}>
              <span aria-hidden="true">{icon}</span> {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
