// Where a lab view gets its sandbox from; tests provide a fake one.
import { createContext } from "react";
import type { SandboxFactory } from "./host";
import { defaultSandboxFactory } from "./iframe";

export const SandboxContext = createContext<SandboxFactory>(defaultSandboxFactory);
