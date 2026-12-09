/** What the backend asks Claude about a lesson's media (src-tauri/src/media/). */
import { z } from "zod";

/** The grader's pick among the candidate images (src-tauri/src/media/verify.rs): a 0-based index, or null for none. */
export const imagePickResponseSchema = z.object({ bestIndex: z.number().int().nullable() });
