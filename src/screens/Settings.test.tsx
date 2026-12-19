import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { monthToDateSpend } from "../ipc/cost";
import { listModels } from "../ipc/models";
import { deleteSecret, hasSecret, setSecret, type SecretName } from "../ipc/secrets";
import { getSettings, updateSetting, type AppSettings } from "../ipc/settings";
import { setThemePreference } from "../theme/theme";
import { Settings } from "./Settings";

vi.mock("../ipc/cost");
vi.mock("../ipc/models");
vi.mock("../ipc/secrets");
vi.mock("../ipc/settings");

const DEFAULTS: AppSettings = {
  "models.planner": "claude-opus-5-5",
  "models.writer": "claude-sonnet-5-5",
  "models.grader": "claude-haiku-5-5",
  "cost.confirmAboveUsd": 1,
  "cost.monthlyWarnUsd": 100,
  "media.imageModel": "",
  "media.videoEnabled": true,
  "tts.voice": "en_US-lessac-medium",
  "tts.autoNarrate": true,
  "ui.theme": "system",
};

/** The pretend keyring. */
let stored: Set<SecretName>;

/** The form of one key or one section, once it has loaded. */
async function form(name: string) {
  const element = await screen.findByRole("form", { name });
  await within(element).findByRole("button", { name: /Save|Replace/ });
  return within(element);
}

function type(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

describe("Settings", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    stored = new Set();
    vi.mocked(hasSecret).mockImplementation((name) => Promise.resolve(stored.has(name)));
    vi.mocked(setSecret).mockImplementation((name) => {
      stored.add(name);
      return Promise.resolve();
    });
    vi.mocked(deleteSecret).mockImplementation((name) => {
      stored.delete(name);
      return Promise.resolve();
    });
    vi.mocked(getSettings).mockResolvedValue(DEFAULTS);
    vi.mocked(updateSetting).mockResolvedValue();
    vi.mocked(monthToDateSpend).mockResolvedValue(0);
    vi.mocked(listModels).mockResolvedValue(null);
  });

  describe("spend", () => {
    it("shows the month-to-date spend in the Cost section", async () => {
      vi.mocked(monthToDateSpend).mockResolvedValue(12.345);
      render(<Settings />);

      const cost = await screen.findByRole("region", { name: "Cost" });
      expect(await within(cost).findByText("This month: $12.35")).toBeInTheDocument();
    });

    it("reports a spend that cannot be read, and keeps the thresholds editable", async () => {
      vi.mocked(monthToDateSpend).mockRejectedValue("database: locked");
      render(<Settings />);

      const cost = await screen.findByRole("region", { name: "Cost" });
      expect(await within(cost).findByRole("alert")).toHaveTextContent(
        "Could not load this month's spend: database: locked",
      );
      expect(within(cost).getByLabelText("Monthly spend warning (USD)")).toBeEnabled();
    });
  });

  describe("API keys", () => {
    it.each(["Anthropic API key", "YouTube Data API key", "Image API key"])(
      "shows %s as Not set, with an empty password field and no Remove",
      async (label) => {
        render(<Settings />);

        const row = await form(label);
        expect(row.getByText("Not set")).toBeInTheDocument();
        const input = row.getByLabelText(label);
        expect(input).toHaveAttribute("type", "password");
        expect(input).toHaveAttribute("autocomplete", "off");
        expect(input).toHaveValue("");
        expect(row.getByRole("button", { name: "Save" })).toBeInTheDocument();
        expect(row.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
      },
    );

    it("saves a key, then shows only that it is set", async () => {
      const { container } = render(<Settings />);
      const row = await form("Anthropic API key");

      type(row.getByLabelText("Anthropic API key"), "test-value");
      fireEvent.click(row.getByRole("button", { name: "Save" }));

      expect(await row.findByText("Set")).toBeInTheDocument();
      expect(setSecret).toHaveBeenCalledWith("anthropic", "test-value");
      expect(row.getByLabelText("Anthropic API key")).toHaveValue("");
      expect(container.innerHTML).not.toContain("test-value");
    });

    it("replaces a stored key", async () => {
      stored.add("imagegen");
      render(<Settings />);
      const row = await form("Image API key");

      type(row.getByLabelText("Image API key"), "new-value");
      fireEvent.click(row.getByRole("button", { name: "Replace" }));

      await waitFor(() => {
        expect(row.getByLabelText("Image API key")).toHaveValue("");
      });
      expect(setSecret).toHaveBeenCalledWith("imagegen", "new-value");
      expect(row.getByText("Set")).toBeInTheDocument();
    });

    it("removes the YouTube key and then shows Not set", async () => {
      stored.add("youtube").add("anthropic");
      render(<Settings />);
      const row = await form("YouTube Data API key");

      fireEvent.click(row.getByRole("button", { name: "Remove" }));

      expect(await row.findByText("Not set")).toBeInTheDocument();
      expect(deleteSecret).toHaveBeenCalledWith("youtube");
      expect(row.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
      expect((await form("Anthropic API key")).getByText("Set")).toBeInTheDocument();
    });

    it("shows an error and stays Not set when saving fails", async () => {
      vi.mocked(setSecret).mockRejectedValue("the value is empty");
      render(<Settings />);
      const row = await form("Anthropic API key");

      fireEvent.click(row.getByRole("button", { name: "Save" }));

      expect(await row.findByRole("alert")).toHaveTextContent("Could not save the key: the value is empty");
      expect(row.getByText("Not set")).toBeInTheDocument();
    });

    it("shows an error and stays Set when removing fails", async () => {
      stored.add("youtube");
      vi.mocked(deleteSecret).mockRejectedValue("keyring: locked");
      render(<Settings />);
      const row = await form("YouTube Data API key");

      fireEvent.click(row.getByRole("button", { name: "Remove" }));

      expect(await row.findByRole("alert")).toHaveTextContent("Could not remove the key: keyring: locked");
      expect(row.getByText("Set")).toBeInTheDocument();
    });

    it("shows an error and no field when the keyring cannot be read", async () => {
      vi.mocked(hasSecret).mockRejectedValue("keyring: unavailable");
      render(<Settings />);

      const alerts = await screen.findAllByRole("alert");

      expect(alerts).toHaveLength(3);
      expect(alerts[0]).toHaveTextContent("keyring: unavailable");
      expect(screen.queryByLabelText("Anthropic API key", { selector: "input" })).not.toBeInTheDocument();
    });
  });

  describe("model pickers", () => {
    const CLAUDE = [
      { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
    ];
    const IMAGES = [
      { id: "gpt-image-2.6-flare", label: "gpt-image-2.6-flare" },
      { id: "gpt-image-2", label: "gpt-image-2" },
    ];

    function withModels() {
      vi.mocked(listModels).mockImplementation((provider) =>
        Promise.resolve(provider === "anthropic" ? CLAUDE : IMAGES),
      );
    }

    function optionLabels(select: HTMLElement) {
      return within(select)
        .getAllByRole("option")
        .map((option) => option.textContent);
    }

    it("offers the key's Claude models by name, with the stored one chosen", async () => {
      withModels();
      render(<Settings />);
      const models = await form("Models");

      const writer = await models.findByRole("combobox", { name: "Writer model" });
      expect(writer).toHaveValue("claude-sonnet-5-5");
      expect(optionLabels(writer)).toEqual(["Claude Fable 5.2", "Claude Sonnet 5.5", "Claude Haiku 5.5"]);
    });

    it("keeps a stored model the key no longer offers as a choice", async () => {
      withModels();
      render(<Settings />);
      const models = await form("Models");

      const planner = await models.findByRole("combobox", { name: "Planner model" });
      expect(planner).toHaveValue("claude-opus-5-5");
      expect(optionLabels(planner)[0]).toBe("claude-opus-5-5 (not offered for your key)");
    });

    it("saves the id of the picked model", async () => {
      withModels();
      render(<Settings />);
      const models = await form("Models");

      type(await models.findByRole("combobox", { name: "Planner model" }), "claude-fable-5-2");
      fireEvent.click(models.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(updateSetting).toHaveBeenCalledWith("models.planner", "claude-fable-5-2");
      });
      expect(updateSetting).toHaveBeenCalledTimes(1);
    });

    it("offers the image models with Off first, and saves a pick", async () => {
      withModels();
      render(<Settings />);
      const media = await form("Media");

      const image = await media.findByRole("combobox", { name: "Image model" });
      expect(image).toHaveValue("");
      expect(optionLabels(image)).toEqual(["Off (no generated images)", "gpt-image-2.6-flare", "gpt-image-2"]);
      type(image, "gpt-image-2");
      fireEvent.click(media.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(updateSetting).toHaveBeenCalledWith("media.imageModel", "gpt-image-2");
      });
    });

    it("falls back to typing the id, and says why, without a key or when listing fails", async () => {
      vi.mocked(listModels).mockImplementation((provider) =>
        provider === "anthropic" ? Promise.reject(new Error("HTTP 401")) : Promise.resolve(null),
      );
      render(<Settings />);

      const models = await form("Models");
      expect(await models.findAllByText("Could not list the models: Error: HTTP 401")).toHaveLength(3);
      expect(models.getByRole("textbox", { name: "Writer model" })).toHaveValue("claude-sonnet-5-5");
      const media = await form("Media");
      expect(await media.findByText("Save the image API key to pick from the models it can use.")).toBeInTheDocument();
      expect(media.getByRole("textbox", { name: "Image model" })).toHaveValue("");
    });

    it("lists the models again once a key is saved", async () => {
      render(<Settings />);
      const models = await form("Models");
      expect(models.getByRole("textbox", { name: "Writer model" })).toBeInTheDocument();
      withModels();

      const anthropic = await form("Anthropic API key");
      type(anthropic.getByLabelText("Anthropic API key"), "sk-ant-test");
      fireEvent.click(anthropic.getByRole("button", { name: "Save" }));

      expect(await models.findByRole("combobox", { name: "Writer model" })).toHaveValue("claude-sonnet-5-5");
    });
  });

  describe("settings", () => {
    it("shows every stored value", async () => {
      vi.mocked(getSettings).mockResolvedValue({ ...DEFAULTS, "media.videoEnabled": false, "ui.theme": "dark" });
      render(<Settings />);

      expect(await screen.findByLabelText("Planner model")).toHaveValue("claude-opus-5-5");
      expect(screen.getByLabelText("Writer model")).toHaveValue("claude-sonnet-5-5");
      expect(screen.getByLabelText("Grader model")).toHaveValue("claude-haiku-5-5");
      expect(screen.getByLabelText("Confirm generations above (USD)")).toHaveValue(1);
      expect(screen.getByLabelText("Monthly spend warning (USD)")).toHaveValue(100);
      expect(screen.getByLabelText("Include videos")).not.toBeChecked();
      expect(screen.getByLabelText("Image model")).toHaveValue("");
      expect(screen.getByLabelText("Narration voice")).toHaveValue("en_US-lessac-medium");
      expect(screen.getByLabelText("Narrate new lessons automatically")).toBeChecked();
      expect(screen.getByLabelText("Colour theme")).toHaveValue("dark");
    });

    it("writes only the changed keys, and each only once", async () => {
      render(<Settings />);
      const models = await form("Models");

      type(models.getByLabelText("Writer model"), "another-model");
      fireEvent.click(models.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(updateSetting).toHaveBeenCalledWith("models.writer", "another-model");
      });
      fireEvent.click(models.getByRole("button", { name: "Save" }));

      expect(updateSetting).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["Cost", "Monthly spend warning (USD)", "12.5", "cost.monthlyWarnUsd", 12.5],
      ["Media", "Image model", "image-model", "media.imageModel", "image-model"],
      ["Theme", "Colour theme", "light", "ui.theme", "light"],
    ])("saves a change in %s with the right type", async (section, label, entered, key, value) => {
      render(<Settings />);
      const fields = await form(section);

      type(fields.getByLabelText(label), entered);
      fireEvent.click(fields.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(updateSetting).toHaveBeenCalledWith(key, value);
      });
    });

    it("applies a saved theme at once, and only once it is saved", async () => {
      setThemePreference("light");
      render(<Settings />);
      const theme = await form("Theme");

      type(theme.getByLabelText("Colour theme"), "dark");
      expect(document.documentElement.dataset.theme).toBe("light");
      fireEvent.click(theme.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("dark");
      });
      setThemePreference("system");
    });

    it("saves every changed key of a section, checkboxes as booleans", async () => {
      render(<Settings />);
      const narration = await form("Narration");

      type(narration.getByLabelText("Narration voice"), "en_GB-alan-medium");
      fireEvent.click(narration.getByLabelText("Narrate new lessons automatically"));
      fireEvent.click(narration.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(vi.mocked(updateSetting).mock.calls).toEqual([
          ["tts.voice", "en_GB-alan-medium"],
          ["tts.autoNarrate", false],
        ]);
      });
    });

    it("shows a rejected value's error in its own section", async () => {
      vi.mocked(updateSetting).mockRejectedValue("invalid: models.writer must be text that is not empty");
      render(<Settings />);
      const models = await form("Models");

      type(models.getByLabelText("Writer model"), " ");
      fireEvent.click(models.getByRole("button", { name: "Save" }));

      expect(await models.findByRole("alert")).toHaveTextContent(
        "Could not save Writer model: invalid: models.writer must be text that is not empty",
      );
      expect(screen.getAllByRole("alert")).toHaveLength(1);
    });

    it("does not store an emptied number as 0", async () => {
      render(<Settings />);
      const cost = await form("Cost");

      type(cost.getByLabelText("Confirm generations above (USD)"), "");
      fireEvent.click(cost.getByRole("button", { name: "Save" }));

      expect(await cost.findByRole("alert")).toHaveTextContent("enter a number");
      expect(updateSetting).not.toHaveBeenCalled();
    });

    it("shows an error, and still the API keys, when the settings cannot be loaded", async () => {
      vi.mocked(getSettings).mockRejectedValue("database: locked");
      render(<Settings />);

      expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the settings: database: locked");
      expect(screen.queryByLabelText("Writer model")).not.toBeInTheDocument();
      expect(await form("Anthropic API key")).toBeDefined();
    });
  });
});
