// Marks that this tab has shown a static about page. The web app's home reads the flag and does
// not send the visitor back here (src/hooks/useAboutLandingRedirect.ts), even when the browser
// sends no Referer for the "browse on the web" link.
try {
  sessionStorage.setItem("orider:about-seen", "1");
} catch {
  // Storage disabled: the Referer check in the app still covers most visitors.
}
