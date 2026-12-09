// Every UI string the screens show (spec: Style & Feel » Feel and comparables): kept here so that they can
// be extracted later. There is no i18n framework; a string with a value in it is a function.
// The lint rule in eslint.config.js keeps string literals out of src/screens/.

const reason = (failure: string, cause: string) => `${failure}: ${cause}`;

export const en = {
  rail: {
    label: "Main",
    home: "Home",
    review: "Review",
    settings: "Settings",
  },

  outcome: {
    correct: "Correct",
    partial: "Partly correct",
    incorrect: "Not quite",
    ungraded: "Self-checked",
    pending: "Grading",
  },

  home: {
    title: "Feynman",
    queryLabel: "What do you want to learn?",
    depthLegend: "Depth",
    depthComingLater: " (coming later)",
    learn: "Learn",
    needsKey: "Learning needs an Anthropic API key.",
    addKeyLink: "Add one in Settings",
    keyCheckFailed: (cause: string) => reason("Could not check for a saved key", cause),
    startFailed: (cause: string) => reason("The course could not be started", cause),
    recentHeading: "Recent courses",
    dueForReview: (count: number) => `Due for review (${String(count)})`,
    recentFailed: (cause: string) => reason("Could not load the recent courses", cause),
    recentEmpty: "Your courses will appear here",
  },

  course: {
    openFailed: (cause: string) => reason("The course could not be opened", cause),
    opening: "Opening the course…",
    generating: "Generating the lesson…",
    generatingPhase: (phase: string, pct: number) => `Generating the lesson: ${phase} (${String(pct)}%)`,
    generationFailed: "The lesson could not be generated.",
    unreadable: "This lesson cannot be shown",
    saveFailed: (cause: string) => reason("Your answer could not be saved", cause),
    noSuchLesson: "the course has no such lesson",
    addToReview: "Add to review",
    reviewFailed: (cause: string) => reason("Add to review failed", cause),
    progressFailed: (cause: string) => reason("Your progress could not be updated", cause),
  },

  review: {
    title: "Review",
    ratings: { again: "Again", hard: "Hard", good: "Good", easy: "Easy" },
    ratingLabel: (label: string, key: number) => `${label} (${String(key)})`,
    loading: "Loading…",
    loadFailed: (cause: string) => reason("Could not load the review session", cause),
    nothingDue: "Nothing is due for review.",
    finished: "Review finished. Well done.",
    backHome: "Back to Home",
    position: (n: number, total: number) => `Card ${String(n)} of ${String(total)}`,
    newSuffix: " (new)",
    front: "Card front",
    back: "Card back",
    showAnswer: "Show answer (Space)",
    suspend: "Suspend (S)",
    openLesson: "Open the lesson",
    rateFailed: (cause: string) => reason("The rating could not be saved", cause),
    suspendFailed: (cause: string) => reason("The card could not be suspended", cause),
  },

  settings: {
    title: "Settings",
    apiKeysHeading: "API keys",
    secrets: {
      anthropic: "Anthropic API key",
      youtube: "YouTube Data API key",
      imagegen: "Image API key",
    },
    keySet: "Set",
    keyNotSet: "Not set",
    saveKey: "Save",
    replaceKey: "Replace",
    removeKey: "Remove",
    keyCheckFailed: (cause: string) => reason("Could not check for a saved key", cause),
    keySaveFailed: (cause: string) => reason("Could not save the key", cause),
    keyRemoveFailed: (cause: string) => reason("Could not remove the key", cause),
    sections: {
      models: "Models",
      cost: "Cost",
      media: "Media",
      narration: "Narration",
      theme: "Theme",
    },
    fields: {
      "models.planner": "Planner model",
      "models.writer": "Writer model",
      "models.grader": "Grader model",
      "cost.confirmAboveUsd": "Confirm generations above (USD)",
      "cost.monthlyWarnUsd": "Monthly spend warning (USD)",
      "media.videoEnabled": "Include videos",
      "media.imageModel": "Image model",
      "tts.voice": "Narration voice",
      "tts.autoNarrate": "Narrate new lessons automatically",
      "ui.theme": "Colour theme",
    },
    themes: {
      system: "System",
      light: "Light",
      dark: "Dark",
    },
    save: "Save",
    enterNumber: (label: string) => `Could not save ${label}: enter a number`,
    fieldSaveFailed: (label: string, cause: string) => reason(`Could not save ${label}`, cause),
    loadFailed: (cause: string) => reason("Could not load the settings", cause),
  },
} as const;
