# Decisions taken in unattended runs

Product and design decisions live in spec.md; this log holds the calls an agent made while nobody could answer.

## #4 multiple-choice plugin (2026-12-08)

- **A repeated key in `selected` counts once.** Otherwise `["red","red","red"]` would score as three correct picks.
- **Feedback lines follow the content's option order, not the shuffled display order.** The grader stays independent of the view.
- **No .deb rebuild or version bump.** The app shell does not mount any activity yet, so nothing a user sees changed.
