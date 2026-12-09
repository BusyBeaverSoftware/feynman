// The Home screen (spec: Product Type » Screens and navigation): ask for a course, or reopen a recent one.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import type { DepthLevel } from "../activities/core/types";
import { DEPTH_LEVELS } from "../depth/levels";
import { estimateCost, monthToDateSpend } from "../ipc/cost";
import { listRecentCourses } from "../ipc/db";
import { startGeneration } from "../ipc/gen";
import { countDueCards } from "../ipc/review";
import { hasSecret } from "../ipc/secrets";
import { getSettings, type AppSettings } from "../ipc/settings";
import type { Course } from "../ipc/types";
import { useShortcut } from "../keyboard/useShortcut";
import { formatEstimate, formatUsd, needsConfirm } from "./cost";

// The depths that can be generated so far; EPIC-04 adds the others.
const ENABLED_DEPTHS: readonly DepthLevel[] = [2, 3];

export function Home() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [depth, setDepth] = useState<DepthLevel>(3); // PLACEHOLDER default (DECISIONS.md, #73)
  // null until the keyring has answered, so the missing-key notice never flashes up for a stored key.
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [recent, setRecent] = useState<Course[]>();
  const [dueCount, setDueCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [keyFailure, setKeyFailure] = useState<string>();
  const [recentFailure, setRecentFailure] = useState<string>();
  // For the estimates and settings: undefined while loading, null if they could not be read.
  const [estimates, setEstimates] = useState<number[] | null>();
  const [settings, setSettings] = useState<AppSettings | null>();
  const [spend, setSpend] = useState<number>();
  const [estimateFailure, setEstimateFailure] = useState<string>();
  const [settingsFailure, setSettingsFailure] = useState<string>();
  const [spendFailure, setSpendFailure] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const learnRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const queryBox = useRef<HTMLInputElement>(null);
  // Set by Ctrl+K, both from another screen and on this one.
  const focusQuery = (useLocation().state as { focusQuery?: number } | null)?.focusQuery;

  useEffect(() => {
    if (focusQuery !== undefined) queryBox.current?.focus();
  }, [focusQuery]);

  useEffect(() => {
    hasSecret("anthropic").then(setHasKey, (reason: unknown) => {
      setKeyFailure(String(reason));
    });
    listRecentCourses(8).then(setRecent, (reason: unknown) => {
      setRecentFailure(String(reason));
    });
    // In the order of DEPTH_LEVELS, so depth n is at index n - 1.
    Promise.all(Object.values(DEPTH_LEVELS).map((level) => estimateCost(level.depth))).then(
      setEstimates,
      (reason: unknown) => {
        setEstimates(null);
        setEstimateFailure(String(reason));
      },
    );
    getSettings().then(setSettings, (reason: unknown) => {
      setSettings(null);
      setSettingsFailure(String(reason));
    });
    monthToDateSpend().then(setSpend, (reason: unknown) => {
      setSpendFailure(String(reason));
    });
    // A failed count only hides the link; Review is also in the rail.
    countDueCards().then(setDueCount, () => undefined);
  }, []);

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  const estimate = estimates?.[depth - 1];
  // Learn waits for the answers, so a quick click cannot get past the confirm step. A failure does
  // not block it: the estimate is advisory, and the real cost is metered either way.
  const costKnown = estimates !== undefined && settings !== undefined;
  const canLearn = !busy && hasKey === true && query.trim() !== "" && costKnown;
  const warnAbove = settings?.["cost.monthlyWarnUsd"];

  async function learn() {
    setBusy(true);
    setError(undefined);
    try {
      const courseId = await startGeneration(query.trim(), depth);
      await navigate(`/course/${courseId}`);
    } catch (reason) {
      setError(String(reason));
      setBusy(false);
    }
  }

  function selectDepth(level: DepthLevel) {
    if (!ENABLED_DEPTHS.includes(level) || level === depth) return;
    setDepth(level);
    setConfirming(false);
  }

  // The one way in for Learn, Enter and Ctrl+Enter, so that none of them gets past the confirm step.
  function submit() {
    if (estimate !== undefined && settings && needsConfirm(estimate, settings["cost.confirmAboveUsd"])) {
      setConfirming(true);
    } else {
      void learn();
    }
  }

  useShortcut("depth-1", () => {
    selectDepth(1);
  });
  useShortcut("depth-2", () => {
    selectDepth(2);
  });
  useShortcut("depth-3", () => {
    selectDepth(3);
  });
  useShortcut("depth-4", () => {
    selectDepth(4);
  });
  useShortcut("depth-5", () => {
    selectDepth(5);
  });
  useShortcut("submit", submit, canLearn);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    // Enter in the box must not get past a disabled button.
    if (canLearn) submit();
  }

  function confirm() {
    setConfirming(false);
    void learn();
  }

  function cancel() {
    setConfirming(false);
    learnRef.current?.focus();
  }

  return (
    <main>
      <h1>Feynman</h1>
      {spend !== undefined && <p>This month: {formatUsd(spend)}</p>}
      {spend !== undefined && warnAbove !== undefined && spend > warnAbove && (
        <p role="status">This month's spend is above your warning level of {formatUsd(warnAbove)}.</p>
      )}
      {spendFailure !== undefined && <p role="alert">Could not load this month's spend: {spendFailure}</p>}
      <form onSubmit={handleSubmit}>
        <p>
          <label htmlFor="query">What do you want to learn?</label>{" "}
          <input
            ref={queryBox}
            id="query"
            type="text"
            maxLength={500}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setConfirming(false);
            }}
          />
        </p>
        <fieldset>
          <legend>Depth</legend>
          {Object.values(DEPTH_LEVELS).map((level) => {
            const id = `depth-${String(level.depth)}`;
            const enabled = ENABLED_DEPTHS.includes(level.depth);
            const cost = estimates?.[level.depth - 1];
            return (
              <p key={level.depth}>
                <input
                  id={id}
                  type="radio"
                  name="depth"
                  aria-describedby={`${id}-description`}
                  checked={depth === level.depth}
                  disabled={!enabled}
                  onChange={() => {
                    selectDepth(level.depth);
                  }}
                />{" "}
                <label htmlFor={id}>{level.name}</label>{" "}
                <span id={`${id}-description`}>
                  {level.structure}
                  {!enabled && " (coming later)"}
                  {cost !== undefined && ` · estimated ${formatEstimate(cost)}`}
                </span>
              </p>
            );
          })}
        </fieldset>
        <button ref={learnRef} type="submit" disabled={!canLearn}>
          Learn
        </button>
        {confirming && estimate !== undefined && (
          <div role="group" aria-label="Confirm cost">
            <p id="confirm-estimate">This generation is estimated to cost {formatEstimate(estimate)}.</p>
            <button ref={confirmRef} type="button" aria-describedby="confirm-estimate" onClick={confirm}>
              Confirm
            </button>{" "}
            <button type="button" onClick={cancel}>
              Cancel
            </button>
          </div>
        )}
        {hasKey === false && (
          <p>
            Learning needs an Anthropic API key. <Link to="/settings">Add one in Settings</Link>
          </p>
        )}
        {keyFailure !== undefined && <p role="alert">Could not check for a saved key: {keyFailure}</p>}
        {estimateFailure !== undefined && <p role="alert">Could not estimate the cost: {estimateFailure}</p>}
        {settingsFailure !== undefined && <p role="alert">Could not load the cost settings: {settingsFailure}</p>}
        {error !== undefined && <p role="alert">The course could not be started: {error}</p>}
      </form>
      {dueCount > 0 && (
        <p>
          <Link to="/review">Due for review ({dueCount})</Link>
        </p>
      )}
      <section aria-labelledby="recent-courses">
        <h2 id="recent-courses">Recent courses</h2>
        {recentFailure !== undefined && <p role="alert">Could not load the recent courses: {recentFailure}</p>}
        {recent?.length === 0 && <p>Your courses will appear here</p>}
        {recent !== undefined && recent.length > 0 && (
          <ul>
            {recent.map((course) => (
              <li key={course.id}>
                <Link to={`/course/${course.id}`}>{course.title ?? course.query}</Link>{" "}
                <span>
                  {DEPTH_LEVELS[course.depth as DepthLevel].name} · {course.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
