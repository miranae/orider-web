import { defineConfig, mergeConfig } from "vite";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import base from "./unified-club-events.vite.config";
const hooks = fileURLToPath(new URL("./fixtures/club-meeting-entry-hooks.ts", import.meta.url));
export default mergeConfig(base, defineConfig({
  define: { "import.meta.env.VITE_CLUB_MEETING_DEPARTURE_DECISION_ENABLED": JSON.stringify("true") },
  optimizeDeps: { entries: ["e2e/fixtures/club-meeting-entry.html"] },
  plugins: [tailwindcss(), { name: "synthetic-club-entry-io", enforce: "pre", resolveId(source, importer) {
    if (!importer?.includes("/src/")) return;
    if (importer.endsWith("/FirebaseSessionBoundary.tsx") && source === "./AuthContext") return hooks;
    if (importer.endsWith("/DepartureDecisionControls.tsx") && source === "../../hooks/useGroup") return hooks;
    if (importer.endsWith("/club-preparation/courseCatalog.ts") && ["../../services/publicCourses", "../courses/courseDetailAsset"].includes(source)) return hooks;
    if (importer.endsWith("/MeetingDiscord.tsx") && source === "firebase/firestore") return hooks;
    if (["../../contexts/AuthContext", "../../hooks/useGroup", "../../features/club-preparation/useClubMeetingsApi", "./useClubMeetingsApi", "../../services/eventDiscovery", "../../services/clubMeetingSource", "../../services/clubCafeSchedule", "../../features/club-preparation/useClubMeeting"].includes(source)) return hooks;
  } }],
}));
