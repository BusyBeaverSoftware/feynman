// What an activity looks like when this version cannot run it (spec: Scope & Budget » Activity framework).
import type { RichText } from "./types";

/** RichText as plain text until the lesson reader brings the Markdown renderer. */
export function PlainText({ text }: { text: RichText }) {
  return <div style={{ whiteSpace: "pre-wrap" }}>{text}</div>;
}

interface UnknownActivityProps {
  prompt: RichText;
  explanation: RichText;
}

export function UnknownActivity({ prompt, explanation }: UnknownActivityProps) {
  return (
    <section>
      <PlainText text={prompt} />
      <p>This activity type is not supported by this version of Feynman.</p>
      <PlainText text={explanation} />
    </section>
  );
}
