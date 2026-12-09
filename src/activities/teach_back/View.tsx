// The answer area of a teach-back; ActivityCard draws everything else, including Ctrl+Enter.
// mustCover is never rendered: it would give the answer away.
import { countWords } from "../../depth/levels";
import type { ActivityViewProps } from "../core/types";
import type { TeachBackContent, TeachBackResponse } from "./schema";

export function TeachBackView(props: ActivityViewProps<TeachBackContent, TeachBackResponse>) {
  const { content, response, mode, busy } = props;
  const words = countWords(response.text);
  const [min = 0, max = 0] = content.wordRange;

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "1em" }}>
      <div style={{ flex: "3 1 20em" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: "0.5em" }}>
          Your explanation
          <textarea
            rows={8}
            value={response.text}
            disabled={busy || mode !== "answering"}
            onChange={(event) => {
              props.onChange({ text: event.target.value });
            }}
          />
        </label>
        <p>
          {words} {words === 1 ? "word" : "words"} (aim for {min}–{max})
        </p>
        {(words < min || words > max) && <p>⚠ Outside the suggested length. You can still submit.</p>}
      </div>
      <aside style={{ flex: "1 1 12em" }}>
        <p>Explain it to: {content.audience}</p>
        {content.forbiddenJargon.length > 0 && <p>Avoid or define: {content.forbiddenJargon.join(", ")}</p>}
      </aside>
    </div>
  );
}
