import { HashRouter, Link, Route, Routes } from "react-router";
import { Settings } from "./screens/Settings";

/** The application shell. Screens arrive with ISSUE-008 (Home and the lesson reader). */
export function App() {
  // Hash routes: the release build serves files over Tauri's protocol, with no server fallback.
  return (
    <HashRouter>
      {/* ISSUE-008 replaces these links with the left rail. */}
      <nav>
        <Link to="/">Home</Link> <Link to="/settings">Settings</Link>
      </nav>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/settings" element={<Settings />} />
      </Routes>
    </HashRouter>
  );
}

function Home() {
  return (
    <main>
      <h1>Feynman</h1>
      <p>What do you want to learn?</p>
    </main>
  );
}
