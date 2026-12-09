// `npm run eval` (DEC-02): has src-tauri/examples/eval.rs generate the lessons with the live API, then
// serves a local page to rate them. It costs money and is never run automatically.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseRatings, renderPage, runDirName, verdict, type EvalEntry } from "./eval-lib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** The rating page of the run in `runDir`. It closes once it has saved a complete set of ratings. */
export function ratingServer(runDir: string, ids: readonly string[]): Server {
  const entries = ids.map((id) => readJson(path.join(runDir, `${id}.json`)) as EvalEntry);
  const { usd } = readJson(path.join(runDir, "run.json")) as { usd: number };
  const page = renderPage(entries);

  const server = createServer((request, response) => {
    const reply = (status: number, type: string, body: string, done?: () => void) => {
      response.writeHead(status, { "content-type": `${type}; charset=utf-8`, connection: "close" });
      response.end(body, done);
    };
    if (request.method === "GET" && request.url === "/") {
      reply(200, "text/html", page);
    } else if (request.method === "POST" && request.url === "/ratings") {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => (body += chunk));
      request.on("end", () => {
        const parsed = parseRatings(body, ids);
        if (!parsed.ok) {
          reply(400, "text/plain", parsed.error);
          return;
        }
        const file = path.join(runDir, "ratings.json");
        const saved = { ratings: parsed.ratings, ratedAt: new Date().toISOString() };
        writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
        const { pass, high, total } = verdict(parsed.ratings);
        const result = `Verdict: ${pass ? "PASS" : "FAIL"} (${String(high)} of ${String(total)} rated 4 or 5)`;
        console.log(result);
        console.log(`Total API cost: $${usd.toFixed(2)}`);
        reply(200, "text/plain", `Saved. ${result}`, () => {
          server.close();
          // A browser's spare connections would otherwise keep the script running.
          server.closeAllConnections();
        });
      });
    } else {
      reply(404, "text/plain", "not found");
    }
  });
  return server;
}

function main(): void {
  const runDir = path.join(ROOT, "eval", "runs", runDirName(new Date()));
  mkdirSync(runDir, { recursive: true });
  const manifest = path.join(ROOT, "src-tauri", "Cargo.toml");
  const generated = spawnSync("cargo", ["run", "--manifest-path", manifest, "--example", "eval", "--", runDir], {
    stdio: "inherit",
  });
  if (generated.error) console.error(generated.error.message);
  if (generated.status !== 0) {
    process.exitCode = generated.status ?? 1;
    return;
  }

  const queries = readJson(path.join(ROOT, "eval", "queries.json")) as { id: string }[];
  const server = ratingServer(
    runDir,
    queries.map((query) => query.id),
  );
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (address === null || typeof address === "string") return;
    const url = `http://127.0.0.1:${String(address.port)}/`;
    console.log(`Rate the lessons at ${url}`);
    // Only a convenience: the URL is printed above.
    spawn("xdg-open", [url], { stdio: "ignore", detached: true })
      .on("error", () => undefined)
      .unref();
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
