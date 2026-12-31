// Marks that this tab has shown a static about page. The web app's home reads the flag and does
// not send the visitor back here (src/hooks/useAboutLandingRedirect.ts), even when the browser
// sends no Referer for the "browse on the web" link.
try {
  sessionStorage.setItem("orider:about-seen", "1");
} catch (err) {
  // The home treats unreadable storage as "seen", so the visitor is not bounced; leave a trace.
  console.warn("orider: could not store the about-seen flag", err);
}

// A same-tab home click is a short-lived diagnostic hint, never proof of identity.
document.addEventListener("click", (event) => {
  if (!event.isTrusted || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element && event.target.closest("a[href]");
  if (!link || (link.target && link.target !== "_self")) return;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin || !/^\/(ko|en)\/?$/.test(url.pathname)) return;
  try {
    sessionStorage.setItem("orider:home-click-at", String(Date.now()));
  } catch {
    // Storage is optional. Do not interrupt navigation.
  }
});
