import { render, type RenderOptions } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { ToastProvider } from "../../contexts/ToastContext";
import { ThemeProvider } from "../../contexts/ThemeContext";
import { LocaleProvider } from "../../contexts/LocaleContext";
import { OriderThemeProvider } from "../../theme";
import { simulateLogin, simulateLogout, setDocData } from "../mocks/firebase";
import { createMockProfile } from "../fixtures/mockData";
import type { UserProfile } from "@shared/types";

interface ProviderOptions {
  route?: string;
  /** 브라우저 기록(history.state)에 기대는 동작은 "browser" 로 렌더한다. */
  router?: "memory" | "browser";
  authenticated?: boolean;
  user?: { isAnonymous?: boolean; uid?: string; displayName?: string; email?: string; photoURL?: string };
  profile?: Partial<UserProfile> & Record<string, unknown>;
}

export function renderWithProviders(
  ui: React.ReactElement,
  options: ProviderOptions & Omit<RenderOptions, "wrapper"> = {},
) {
  const { route = "/", router = "memory", authenticated = false, user, profile, ...renderOptions } = options;

  if (authenticated) {
    const mockUser = {
      ...(user?.isAnonymous !== undefined ? { isAnonymous: user.isAnonymous } : {}),
      uid: user?.uid ?? "test-uid",
      displayName: user?.displayName ?? "Test User",
      email: user?.email ?? "test@example.com",
      photoURL: user?.photoURL ?? null,
    };
    simulateLogin(mockUser);
    // Set user profile in mock Firestore
    const mockProfile = createMockProfile({
      nickname: mockUser.displayName ?? "Test User",
      email: mockUser.email,
      photoURL: mockUser.photoURL,
      ...profile,
    });
    setDocData(`users/${mockUser.uid}`, mockProfile as unknown as Record<string, unknown>);
  } else {
    simulateLogout();
  }

  const localeUserId = authenticated ? (user?.uid ?? "test-uid") : null;
  const queryClient = new QueryClient();

  if (router === "browser") window.history.replaceState(null, "", route);

  function Wrapper({ children }: { children: React.ReactNode }) {
    const providers = (
      <ThemeProvider>
        <OriderThemeProvider>
          <AuthProvider>
            <LocaleProvider userId={localeUserId}>
              <QueryClientProvider client={queryClient}>
                <ToastProvider>{children}</ToastProvider>
              </QueryClientProvider>
            </LocaleProvider>
          </AuthProvider>
        </OriderThemeProvider>
      </ThemeProvider>
    );
    return router === "browser"
      ? <BrowserRouter>{providers}</BrowserRouter>
      : <MemoryRouter initialEntries={[route]}>{providers}</MemoryRouter>;
  }

  return render(ui, { wrapper: Wrapper, ...renderOptions });
}
