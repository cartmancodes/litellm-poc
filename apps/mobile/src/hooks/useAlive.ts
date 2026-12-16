import { useCallback, useEffect, useRef } from "react";

/** Whether the part of the screen is still there, for a result that comes after it left. */
export function useAlive(): () => boolean {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return useCallback(() => alive.current, []);
}
