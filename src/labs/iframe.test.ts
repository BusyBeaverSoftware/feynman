// jsdom enforces neither CSP nor sandboxing, and never runs the srcdoc: these cover the host side of the frame only.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createIframeSandbox, defaultSandboxFactory } from "./iframe";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function setUp() {
  const sandbox = createIframeSandbox();
  const iframe = document.querySelector("iframe");
  if (!iframe?.contentWindow) throw new Error("no iframe");
  const source = iframe.contentWindow;
  const postMessage = vi.spyOn(source, "postMessage").mockImplementation(() => {});
  const received: unknown[] = [];
  sandbox.onMessage((data) => received.push(data));
  const emit = (data: unknown, from: MessageEventSource | null = source) => {
    window.dispatchEvent(new MessageEvent("message", { data, source: from }));
  };
  return { sandbox, iframe, postMessage, received, emit };
}

/** Whether `promise` has resolved once pending callbacks have run. */
async function isResolved(promise: Promise<void>): Promise<boolean> {
  let resolved = false;
  void promise.then(() => (resolved = true));
  await new Promise((resolve) => setTimeout(resolve, 0));
  return resolved;
}

const load = { t: "load", runtime: "javascript", files: {} } as const;

describe("createIframeSandbox", () => {
  it("adds a hidden, script-only iframe to the container", () => {
    const container = document.body.appendChild(document.createElement("div"));
    createIframeSandbox(container);
    const iframe = container.querySelector("iframe");

    expect(iframe?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe?.title).toBe("Lab sandbox");
    expect(iframe?.tabIndex).toBe(-1);
    expect(iframe?.getAttribute("aria-hidden")).toBe("true");
    expect(iframe?.style.display).not.toBe("none");
  });

  it("is the default sandbox factory, attaching to the body", () => {
    defaultSandboxFactory();
    expect(document.body.querySelector("iframe")).not.toBeNull();
  });

  it("loads a document whose CSP allows the boot script by hash", () => {
    const { iframe } = setUp();
    const boot = readFileSync(path.join(process.cwd(), "src/labs/sandbox/boot.js"), "utf8");
    const hash = createHash("sha256").update(boot, "utf8").digest("base64");
    const srcdoc = new DOMParser().parseFromString(iframe.srcdoc, "text/html");
    const csp = srcdoc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content");

    expect(csp).toContain(`'sha256-${hash}'`);
    expect(srcdoc.querySelector("script")?.textContent).toBe(boot);
  });

  it("forwards messages from its own frame only", async () => {
    const { sandbox, received, emit } = setUp();
    emit({ t: "ready" }, window);
    emit({ t: "ready" }, null);
    expect(received).toEqual([]);
    expect(await isResolved(sandbox.ready)).toBe(false);

    emit({ anything: 1 });
    expect(received).toEqual([{ anything: 1 }]);
    expect(await isResolved(sandbox.ready)).toBe(false);
  });

  it("resolves `ready` on the frame's ready message", async () => {
    const { sandbox, emit } = setUp();
    emit({ t: "ready" });
    expect(await isResolved(sandbox.ready)).toBe(true);
  });

  it("posts to the frame, and stops forwarding to an unsubscribed listener", () => {
    const { sandbox, postMessage, emit } = setUp();
    const listener = vi.fn();
    sandbox.onMessage(listener)();
    emit({ t: "ready" });
    sandbox.post(load);

    expect(listener).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(load, "*");
  });

  it("does nothing after `destroy`", () => {
    const { sandbox, postMessage, received, emit } = setUp();
    sandbox.destroy();
    sandbox.post(load);
    emit({ t: "ready" });

    expect(document.querySelector("iframe")).toBeNull();
    expect(postMessage).not.toHaveBeenCalled();
    expect(received).toEqual([]);
  });

  it("is dead after a second load", () => {
    const { sandbox, iframe, postMessage, received, emit } = setUp();
    // The first load is the sandbox document itself. (jsdom's own load event has not fired yet in a synchronous test.)
    iframe.dispatchEvent(new Event("load"));
    sandbox.post(load);
    expect(postMessage).toHaveBeenCalledTimes(1);

    iframe.dispatchEvent(new Event("load"));
    sandbox.post(load);
    emit({ t: "ready" });

    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(received).toEqual([]);
  });
});
