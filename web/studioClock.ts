import { createContext, useContext } from "react";

// Null leaves the production animation clocks running. Zero is a valid
// Studio frame, including when the playhead is paused or scrubbed backwards.
export const StudioClock = createContext<number | null>(null);

export function useStudioClock(): number | null {
  return useContext(StudioClock);
}
