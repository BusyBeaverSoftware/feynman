// Whether the webview thinks it is online. WebKitGTK may say yes on a network with no internet; the video
// block then shows the embed, which cannot load, rather than the stored thumbnail.
import { useEffect, useState } from "react";

export function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
    };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update(); // it may have changed between the first render and now
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return online;
}
