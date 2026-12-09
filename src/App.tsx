import { HashRouter, Link, Route, Routes } from "react-router";
import { Course } from "./screens/Course";
import { Settings } from "./screens/Settings";

/** The application shell. The Home screen and the left rail arrive with #73. */
export function App() {
  // Hash routes: the release build serves files over Tauri's protocol, with no server fallback.
  return (
    <HashRouter>
      {/* #73 replaces these links with the left rail. */}
      <nav>
        <Link to="/">Home</Link> <Link to="/settings">Settings</Link>
      </nav>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/course/:courseId/:lessonId?" element={<Course />} />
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
