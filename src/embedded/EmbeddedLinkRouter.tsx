import { useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { UNSAFE_NavigationContext, createPath, useLocation, useNavigate } from "react-router-dom";
import { EmbeddedPreviousPathContext } from "./EmbeddedNavigationContext";
import { embeddedNavigationDepth } from "./navigationDepth";
import { embeddedClubDetailDestination, embeddedInternalDestination } from "./hubNavigation";

/** Map internal Link targets at the router boundary so Link owns replace, state and click handling. */
export function EmbeddedLinkRouter({ children }: { children: ReactNode }) {
  const context = useContext(UNSAFE_NavigationContext);
  const { pathname, search, key } = useLocation();
  const visited = useRef(new Map<number, string>());
  const navigate = useNavigate();
  const depth = embeddedNavigationDepth(window.history);
  useLayoutEffect(() => { visited.current.set(depth, pathname); }, [depth, key, pathname]);
  const backTo = (to: string) => {
    const destination = embeddedInternalDestination(pathname, to, search)
      ?? embeddedClubDetailDestination(pathname, to, true);
    const previousPath = visited.current.get(depth - 1);
    const destinationPath = destination?.split(/[?#]/)[0];
    if (!previousPath || !destinationPath || previousPath.replace(/\/$/, "") !== destinationPath.replace(/\/$/, "")) return false;
    navigate(-1);
    return true;
  };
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
  return <UNSAFE_NavigationContext.Provider value={value}>
    <EmbeddedPreviousPathContext.Provider value={backTo}>{children}</EmbeddedPreviousPathContext.Provider>
  </UNSAFE_NavigationContext.Provider>;
}
