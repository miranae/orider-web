import { defineConfig, mergeConfig } from "vite";
import base from "./club-meeting-entry.vite.config";

export default mergeConfig(base, defineConfig({
  define: {
    "import.meta.env.VITE_EXTERNAL_MEETING_NOTICES_ENABLED": JSON.stringify("true"),
    "import.meta.env.VITE_EXTERNAL_NOTICE_DEPARTURE_ENABLED": JSON.stringify("true"),
  },
  optimizeDeps: { entries: ["e2e/fixtures/external-meeting-notice.html"] },
  plugins: [{
    name: "external-notice-test-route",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (/^\/(ko|en)\/(club\/fixture\/|external-notices\/)/.test(req.url ?? "")) {
          req.url = "/e2e/fixtures/external-meeting-notice.html";
        }
        next();
      });
    },
  }],
}));
