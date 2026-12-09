// The answer area of a project; ActivityCard draws everything else, including Ctrl+Enter.
import { useState } from "react";
import { Markdown } from "../../lesson/Markdown";
import type { ActivityViewProps } from "../core/types";
import type { ProjectContent, ProjectResponse } from "./schema";

const column = { display: "flex", flexDirection: "column", gap: "0.5em" } as const;

export function ProjectView(props: ActivityViewProps<ProjectContent, ProjectResponse>) {
  const { content, response, mode, busy } = props;
  // The checklist is local state: not part of the response and not graded.
  const [done, setDone] = useState<Record<number, boolean>>({});
  const disabled = busy || mode !== "answering";

  const update = (key: string, value: ProjectResponse["deliverables"][string]) => {
    props.onChange({ ...response, deliverables: { ...response.deliverables, [key]: value } });
  };

  const [pickError, setPickError] = useState<string>();
  // A cancelled dialog changes nothing; a rejected one shows why.
  const choose = async (key: string) => {
    setPickError(undefined);
    try {
      const file = await props.pickFile?.();
      if (file) update(key, { file });
    } catch (error) {
      setPickError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <section>
      <Markdown text={content.brief} />
      <h4>Milestones</h4>
      <ul style={{ listStyle: "none", padding: 0 }}>
        {content.milestones.map((milestone, index) => (
          <li key={milestone}>
            <label>
              <input
                type="checkbox"
                checked={done[index] ?? false}
                onChange={(event) => {
                  setDone({ ...done, [index]: event.target.checked });
                }}
              />{" "}
              {milestone}
            </label>
          </li>
        ))}
      </ul>
      {content.deliverables.map((d) => {
        const given = response.deliverables[d.key];
        if (d.kind === "file") {
          return (
            <div key={d.key} style={column}>
              <p>{d.description}</p>
              <div>
                <button
                  type="button"
                  disabled={disabled || !props.pickFile}
                  onClick={() => {
                    void choose(d.key);
                  }}
                >
                  Choose file…
                </button>{" "}
                {given?.file && <span>{given.file.name}</span>}
              </div>
            </div>
          );
        }
        if (d.kind === "code") {
          const code = given?.code ?? { language: "", content: "" };
          return (
            <div key={d.key} style={column}>
              <label style={column}>
                {d.description}
                <textarea
                  rows={10}
                  spellCheck={false}
                  style={{ fontFamily: "monospace" }}
                  value={code.content}
                  disabled={disabled}
                  onChange={(event) => {
                    update(d.key, { code: { ...code, content: event.target.value } });
                  }}
                />
              </label>
              <label>
                Language{" "}
                <input
                  type="text"
                  value={code.language}
                  disabled={disabled}
                  onChange={(event) => {
                    update(d.key, { code: { ...code, language: event.target.value } });
                  }}
                />
              </label>
            </div>
          );
        }
        return (
          <label key={d.key} style={column}>
            {d.description}
            <textarea
              rows={8}
              value={given?.text ?? ""}
              disabled={disabled}
              onChange={(event) => {
                update(d.key, { text: event.target.value });
              }}
            />
          </label>
        );
      })}
      {pickError && <p role="alert">{pickError}</p>}
    </section>
  );
}
