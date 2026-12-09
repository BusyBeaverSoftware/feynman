// The simulation-lab plugin: a model the learner explores with sliders to complete tasks.
import type { ActivityPlugin } from "../core/types";
import { gradeSimulationLab } from "./grade";
import { generationGuide } from "./guide";
import {
  simulationLabContentSchema,
  simulationLabResponseSchema,
  validateSimulationLab,
  type SimulationLabContent,
  type SimulationLabResponse,
} from "./schema";
import { runtimeValidateSimulationLab } from "./validate";
import { SimulationLabView } from "./View";

export const simulationLabPlugin: ActivityPlugin<SimulationLabContent, SimulationLabResponse> = {
  type: "simulation_lab",
  schemaVersion: 1,
  displayName: "Simulation lab",
  contentSchema: simulationLabContentSchema,
  responseSchema: simulationLabResponseSchema,
  grading: "runtime",
  gradesOffline: true,
  minDepth: 3,
  reviewable: false,
  generationGuide,
  validate: validateSimulationLab,
  runtimeValidate: runtimeValidateSimulationLab,
  initialResponse: () => ({ completedTasks: {} }),
  canSubmit: (_content, response) =>
    Object.keys(response.completedTasks).length > 0 || (response.observation ?? "").trim() !== "",
  grade: gradeSimulationLab,
  View: SimulationLabView,
};
