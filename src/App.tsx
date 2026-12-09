import { useState } from "react";
import { HashRouter, NavLink, Route, Routes, useNavigate } from "react-router";
import { ShortcutHelp } from "./keyboard/ShortcutHelp";
import { useShortcut } from "./keyboard/useShortcut";
import { Course } from "./screens/Course";
import { Home } from "./screens/Home";
import { Library } from "./screens/Library";
import { Review } from "./screens/Review";
import { Settings } from "./screens/Settings";

// Only the screens that exist; Review and Progress add themselves.
const RAIL_ENTRIES = [
  { to: "/", icon: "⌂", label: "Home" },
  { to: "/library", icon: "☰", label: "Library" },
  { to: "/review", icon: "↻", label: "Review" },
  { to: "/settings", icon: "⚙", label: "Settings" },
];

/** The application shell: the left rail beside the current screen. */
export function App() {
  // Hash routes: the release build serves files over Tauri's protocol, with no server fallback.
  return (
    <HashRouter>
      <div style={{ display: "flex", alignItems: "flex-start", gap: "1.5rem" }}>
        <LeftRail />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/library" element={<Library />} />
          <Route path="/review" element={<Review />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/course/:courseId/:lessonId?" element={<Course />} />
        </Routes>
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
    <nav aria-label="Main">
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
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
