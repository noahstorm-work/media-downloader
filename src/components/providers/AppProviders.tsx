import type { ReactNode } from "react";
import { BrowserRouter } from "react-router-dom";
import { Toaster } from "sonner";
import { useThemeStore } from "@/stores/themeStore";
import { ThemeProvider } from "./ThemeProvider";

function ThemedToaster() {
  const theme = useThemeStore((state) => state.theme);
  return <Toaster theme={theme} richColors closeButton position="top-right" />;
}

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <BrowserRouter>
      <ThemeProvider>{children}</ThemeProvider>
      <ThemedToaster />
    </BrowserRouter>
  );
}
