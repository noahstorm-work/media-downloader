import { lazy } from "react";
import { Route, Routes } from "react-router-dom";
import { AppShell } from "@/components/layout/AppShell";

// Each page loads on first visit, so startup only parses the shell and the
// page in front of the user instead of all four screens at once.
const HomePage = lazy(() =>
  import("@/features/home/HomePage").then((module) => ({
    default: module.HomePage,
  })),
);
const QueuePage = lazy(() =>
  import("@/features/queue/QueuePage").then((module) => ({
    default: module.QueuePage,
  })),
);
const LibraryPage = lazy(() =>
  import("@/features/library/LibraryPage").then((module) => ({
    default: module.LibraryPage,
  })),
);
const SettingsPage = lazy(() =>
  import("@/features/settings/SettingsPage").then((module) => ({
    default: module.SettingsPage,
  })),
);

export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<HomePage />} />
        <Route path="queue" element={<QueuePage />} />
        <Route path="library" element={<LibraryPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
    </Routes>
  );
}
