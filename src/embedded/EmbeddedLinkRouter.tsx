import { useContext, useMemo, type ReactNode } from "react";
import { UNSAFE_NavigationContext, createPath, useLocation } from "react-router-dom";
import { embeddedInternalDestination } from "./hubNavigation";

/** Map internal Link targets at the router boundary so Link owns replace, state and click handling. */
export function EmbeddedLinkRouter({ children }: { children: ReactNode }) {
  const context = useContext(UNSAFE_NavigationContext);
  const { pathname, search } = useLocation();
  const value = useMemo(() => {
    const { navigator } = context;
    const map = (to: Parameters<typeof navigator.push>[0]) => {
      const destination = typeof to === "string" ? to : createPath(to);
      return embeddedInternalDestination(pathname, destination, search) ?? to;
    };
    return {
      ...context,
      navigator: {
        ...navigator,
        push: (...[to, state, options]: Parameters<typeof navigator.push>) => navigator.push(map(to), state, options),
        replace: (...[to, state, options]: Parameters<typeof navigator.replace>) => navigator.replace(map(to), state, options),
      },
    };
  }, [context, pathname, search]);
  return <UNSAFE_NavigationContext.Provider value={value}>{children}</UNSAFE_NavigationContext.Provider>;
}
