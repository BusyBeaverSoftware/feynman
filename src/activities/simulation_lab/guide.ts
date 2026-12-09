// Injected into generation prompts. A .ts string, not guide.md: gen-schemas runs under tsx, which cannot import ?raw.
export const generationGuide = `Use simulation_lab when the learner should discover how a dynamic system behaves by changing its parameters.
- moduleSource: plain JavaScript (no import or export) defining function init(params), function step(state, params, dt) and function draw(ctx, state, w, h). init and step return a state object, never null or a primitive. Use no network, DOM, timers, self, postMessage or globalThis.
- draw repaints the whole canvas (w 640, h 400) with 2D context calls only.
- params: 1 to 6 sliders. key is a JavaScript name; min < max, step > 0, initial within range.
- dt: seconds of model time per tick, 0.001 to 1; the app runs 30 ticks per second. Keep the model stable over the whole slider range.
- tasks: 1 to 5, weights summing to 1. check is one JavaScript expression over (state, params, t), t in seconds, e.g. "state.y < 0.01 && t > 2". It runs after every tick and must never throw. A task should need the learner to change a slider.
- observationPrompt (optional): ask what the learner saw and why.
- points 5 to 50. Explain in intro what the picture shows.`;
