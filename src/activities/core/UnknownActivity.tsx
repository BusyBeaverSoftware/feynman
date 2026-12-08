// What an activity looks like when this version cannot run it (spec: Scope & Budget » Activity framework).
import { Markdown } from "../../lesson/Markdown";
import type { RichText } from "./types";

interface UnknownActivityProps {
  prompt: RichText;
  explanation: RichText;
}

export function UnknownActivity({ prompt, explanation }: UnknownActivityProps) {
  return (
    <section>
      <Markdown text={prompt} />
      <p>This activity type is not supported by this version of Feynman.</p>
      <Markdown text={explanation} />
    </section>
  );
}
