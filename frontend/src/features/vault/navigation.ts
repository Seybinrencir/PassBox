import { useCallback, useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";

/** Back to the screen before, or to `fallback` if PassBox was opened on this screen. */
export function useLeave(): (fallback: string) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return (fallback) => {
    if (location.key === "default") void navigate(fallback, { replace: true });
    else void navigate(-1);
  };
}

/**
 * Whether the screen is still shown. A request can end after the user has gone to another screen,
 * and then it must not take them back.
 */
export function useStillShown(): () => boolean {
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  return useCallback(() => shown.current, []);
}
