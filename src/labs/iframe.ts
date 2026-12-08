// The real SandboxFrame: a hidden, opaque-origin iframe (spec: Platform & Stack » Lab runtimes and sandboxing).
import { labSrcdoc } from "virtual:lab-sandbox";
import type { SandboxFactory, SandboxFrame } from "./host";
import { sandboxToHostSchema } from "./protocol";

export function createIframeSandbox(container: HTMLElement = document.body): SandboxFrame {
  const iframe = document.createElement("iframe");
  // Never add allow-same-origin: with allow-scripts it would let lab code reach the app.
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.srcdoc = labSrcdoc;
  iframe.title = "Lab sandbox";
  iframe.tabIndex = -1;
  iframe.setAttribute("aria-hidden", "true");
  // Visually hidden rather than `display: none`, so the webview keeps the frame running normally.
  Object.assign(iframe.style, { position: "absolute", width: "1px", height: "1px", opacity: "0", border: "0" });
  Object.assign(iframe.style, { left: "-9999px", pointerEvents: "none" });

  const listeners = new Set<(data: unknown) => void>();
  let loads = 0;
  let dead = false;
  let resolveReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  function receive(event: MessageEvent): void {
    // A removed iframe has no contentWindow, and a message can have no source: those must not match.
    if (dead || !iframe.contentWindow || event.source !== iframe.contentWindow) return;
    if (sandboxToHostSchema.safeParse(event.data).data?.t === "ready") resolveReady();
    for (const listener of listeners) listener(event.data);
  }
  window.addEventListener("message", receive);
  // The first load is the sandbox document. A second means the frame navigated: what it holds now has the same
  // contentWindow but is not the sandbox, so nothing more is sent to it or accepted from it.
  iframe.addEventListener("load", () => {
    loads += 1;
    if (loads > 1) dead = true;
  });
  container.append(iframe);

  return {
    ready,
    post(msg) {
      if (!dead) iframe.contentWindow?.postMessage(msg, "*");
    },
    onMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    destroy() {
      dead = true;
      window.removeEventListener("message", receive);
      listeners.clear();
      iframe.remove();
    },
  };
}

export const defaultSandboxFactory: SandboxFactory = createIframeSandbox;
