// Marks that this tab has shown a static about page. The web app's home reads the flag and does
// not send the visitor back here (src/hooks/useAboutLandingRedirect.ts), even when the browser
// sends no Referer for the "browse on the web" link.
try {
  sessionStorage.setItem("orider:about-seen", "1");
} catch (err) {
  // The home treats unreadable storage as "seen", so the visitor is not bounced; leave a trace.
  console.warn("orider: could not store the about-seen flag", err);
}
