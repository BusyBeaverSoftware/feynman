import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteCourse, listCourses, setCourseArchived } from "../ipc/db";
import type { Course } from "../ipc/types";
import { Library } from "./Library";

vi.mock("../ipc/db");

function course(id: string, fields: Partial<Course> = {}): Course {
  return {
    id,
    query: `query of ${id}`,
    depth: 3,
    title: `Title of ${id}`,
    status: "ready",
    planJson: null,
    reviewEnabled: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    lastOpenedAt: null,
    ...fields,
  };
}

const COURSES = [
  course("tcp", { title: "Congestion Control", query: "how does TCP work" }),
  course("sky", { title: null, query: "Why is the SKY blue", depth: 2, status: "planning" }),
  course("rome", { title: "The fall of Rome", query: "why did Rome fall", depth: 2 }),
  course("old", { title: "Old course", status: "archived" }),
];

function Reader() {
  return <p>Reading {useParams().courseId}</p>;
}

/** Renders the Library and waits for the database to have answered. */
async function renderLibrary(courses: Course[] = COURSES) {
  vi.mocked(listCourses).mockResolvedValue(courses);
  render(
    <StrictMode>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<Library />} />
          <Route path="/course/:courseId" element={<Reader />} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );
  await act(() => Promise.resolve());
}

const names = () => screen.queryAllByRole("link").map((link) => link.textContent);
const row = (name: string) => within(screen.getByRole("link", { name }).closest("li") as HTMLElement);
const type = (text: string) =>
  fireEvent.change(screen.getByRole("searchbox", { name: "Filter by title or question" }), {
    target: { value: text },
  });
const chooseDepth = (value: string) =>
  fireEvent.change(screen.getByRole("combobox", { name: "Depth" }), { target: { value } });
const show = (name: "Active" | "Archived") => fireEvent.click(screen.getByRole("radio", { name }));
const press = async (button: HTMLElement) => {
  fireEvent.click(button);
  await act(() => Promise.resolve());
};

describe("Library", () => {
  const confirmDialog = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("confirm", confirmDialog);
    vi.mocked(deleteCourse).mockResolvedValue();
    vi.mocked(setCourseArchived).mockResolvedValue();
  });

  afterEach(() => {
    expect(confirmDialog).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("lists the courses in the order returned, each with its depth and status", async () => {
    await renderLibrary();

    expect(names()).toEqual(["Congestion Control", "Why is the SKY blue", "The fall of Rome"]);
    expect(screen.getAllByRole("listitem")[1]).toHaveTextContent("Why is the SKY blue Explainer · planning");
    expect(screen.getByRole("link", { name: "Congestion Control" })).toHaveAttribute("href", "/course/tcp");
  });

  it("opens a course", async () => {
    await renderLibrary();
    fireEvent.click(screen.getByRole("link", { name: "The fall of Rome" }));
    expect(await screen.findByText("Reading rome")).toBeInTheDocument();
  });

  it.each([
    ["congestion", ["Congestion Control"]],
    ["  tcp  ", ["Congestion Control"]],
    ["sky", ["Why is the SKY blue"]],
    ["ROME", ["The fall of Rome"]],
    ["nothing like this", []],
  ])("narrows by title and query for %j", async (text, expected) => {
    await renderLibrary();
    type(text);
    expect(names()).toEqual(expected);
  });

  it("narrows by depth, together with the text, and All widens again", async () => {
    await renderLibrary();
    const options = within(screen.getByRole("combobox", { name: "Depth" })).getAllByRole("option");
    expect(options.map((option) => option.getAttribute("value"))).toEqual(["all", "1", "2", "3", "4", "5"]);

    chooseDepth("2");
    expect(names()).toEqual(["Why is the SKY blue", "The fall of Rome"]);
    type("rome");
    expect(names()).toEqual(["The fall of Rome"]);
    chooseDepth("5");
    expect(names()).toEqual([]);
    expect(screen.getByText("No courses match these filters")).toBeInTheDocument();
    type("");
    chooseDepth("all");
    expect(names()).toHaveLength(3);
  });

  it("shows no archived course by default and only those under Archived", async () => {
    await renderLibrary();
    expect(screen.getByRole("radio", { name: "Active" })).toBeChecked();
    expect(names()).not.toContain("Old course");

    show("Archived");
    expect(names()).toEqual(["Old course"]);
  });

  it("offers Archive for ready courses only, Restore for archived ones and Delete for all", async () => {
    await renderLibrary([...COURSES, course("bad", { status: "failed" })]);
    const buttons = (name: string) =>
      row(name)
        .getAllByRole("button")
        .map((button) => button.textContent);

    expect(buttons("Congestion Control")).toEqual(["Archive", "Delete"]);
    expect(buttons("Why is the SKY blue")).toEqual(["Delete"]);
    expect(buttons("Title of bad")).toEqual(["Delete"]);
    show("Archived");
    expect(buttons("Old course")).toEqual(["Restore", "Delete"]);
  });

  it("moves an archived course under Archived without loading the list again", async () => {
    await renderLibrary();
    vi.mocked(listCourses).mockClear();
    await press(row("Congestion Control").getByRole("button", { name: "Archive" }));

    expect(setCourseArchived).toHaveBeenCalledExactlyOnceWith("tcp", true);
    expect(names()).not.toContain("Congestion Control");
    show("Archived");
    expect(names()).toEqual(["Congestion Control", "Old course"]);
    expect(listCourses).not.toHaveBeenCalled();
  });

  it("restores an archived course to ready", async () => {
    await renderLibrary();
    show("Archived");
    await press(row("Old course").getByRole("button", { name: "Restore" }));

    expect(setCourseArchived).toHaveBeenCalledExactlyOnceWith("old", false);
    expect(names()).toEqual([]);
    show("Active");
    expect(row("Old course").getByRole("button", { name: "Archive" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Old course" }).closest("li")).toHaveTextContent("Lesson · ready");
  });

  const question = 'Delete "Congestion Control" and its files? This cannot be undone.';
  const askToDelete = () => press(row("Congestion Control").getByRole("button", { name: "Delete" }));
  const confirmRow = () => within(screen.getByText(question).closest("li") as HTMLElement);

  it("asks inside the page, and Cancel changes nothing and returns focus", async () => {
    await renderLibrary();
    await askToDelete();

    const cancel = confirmRow().getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    expect(confirmRow().getByRole("button", { name: "Delete" })).toBeEnabled();
    await press(cancel);

    expect(screen.queryByText(question)).not.toBeInTheDocument();
    expect(row("Congestion Control").getByRole("button", { name: "Delete" })).toHaveFocus();
    expect(names()).toHaveLength(3);
    expect(deleteCourse).not.toHaveBeenCalled();
  });

  it("deletes the course on confirmation and removes its row", async () => {
    await renderLibrary();
    await askToDelete();
    await press(confirmRow().getByRole("button", { name: "Delete" }));

    expect(deleteCourse).toHaveBeenCalledExactlyOnceWith("tcp");
    expect(screen.queryByText(question)).not.toBeInTheDocument();
    expect(names()).toEqual(["Why is the SKY blue", "The fall of Rome"]);
  });

  it("deletes once, and cannot be cancelled, while the call is pending", async () => {
    vi.mocked(deleteCourse).mockReturnValue(new Promise(() => undefined));
    await renderLibrary();
    await askToDelete();
    const confirm = confirmRow().getByRole("button", { name: "Delete" });
    await press(confirm);

    expect(confirm).toBeDisabled();
    expect(confirmRow().getByRole("button", { name: "Cancel" })).toBeDisabled();
    await press(confirm);
    expect(deleteCourse).toHaveBeenCalledTimes(1);
  });

  it("shows a failed delete and lets it be tried again", async () => {
    vi.mocked(deleteCourse).mockRejectedValueOnce("disk full");
    await renderLibrary();
    await askToDelete();
    await press(confirmRow().getByRole("button", { name: "Delete" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Could not delete the course: disk full");
    await press(confirmRow().getByRole("button", { name: "Delete" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(names()).toHaveLength(2);
  });

  it.each([
    ["Active", "Congestion Control", "Archive", "Could not archive the course: locked"],
    ["Archived", "Old course", "Restore", "Could not restore the course: locked"],
  ] as const)("keeps the row and says so when %s %s cannot be changed", async (filter, name, button, message) => {
    vi.mocked(setCourseArchived).mockRejectedValue("locked");
    await renderLibrary();
    show(filter);
    await press(row(name).getByRole("button", { name: button }));

    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(row(name).getByRole("button", { name: button })).toBeEnabled();
  });

  it("says where courses will appear when there are none", async () => {
    await renderLibrary([]);
    expect(screen.getByText("Your courses will appear here")).toBeInTheDocument();
  });

  it("reports a database that cannot be read", async () => {
    vi.mocked(listCourses).mockRejectedValue("no database");
    render(
      <MemoryRouter>
        <Library />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the courses: no database");
  });
});
