import { HashRouter, NavLink, Route, Routes } from "react-router";
import { Course } from "./screens/Course";
import { Home } from "./screens/Home";
import { Settings } from "./screens/Settings";
import { en } from "./strings/en";

// Only the screens that exist; Library, Review and Progress add themselves.
const RAIL_ENTRIES = [
  { to: "/", icon: "⌂", label: en.rail.home },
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
            <Route path="/settings" element={<Settings />} />
            <Route path="/course/:courseId/:lessonId?" element={<Course />} />
          </Routes>
        </div>
      </div>
    </HashRouter>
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
