import { useEffect, useMemo, useRef, useState, type ImgHTMLAttributes } from "react";
import { useTranslation } from "react-i18next";
import { useNativeActivityPhoto } from "../../hooks/useNativeActivityPhoto";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { type NativePhotoReference } from "../../services/nativeActivityPhoto";
import { logClientError } from "../../services/errorLogger";
import { Button, Text } from "../../theme/components";

export function NativeActivityPhotoImage({ nativePhoto, onAccessRevoked, retryable = false, retainOnScroll = false, ...props }: ImgHTMLAttributes<HTMLImageElement> & {
  nativePhoto: NativePhotoReference; onAccessRevoked?: () => void; retryable?: boolean; retainOnScroll?: boolean;
}) {
  const { t } = useTranslation("activity");
  const services = useFirebaseServices();
  const viewer = services.auth?.currentUser;
  const anchor = useRef<HTMLSpanElement>(null);
  const scopeKey = retainOnScroll ? JSON.stringify([
    viewer?.uid, viewer?.metadata?.lastSignInTime, nativePhoto.activityId, nativePhoto.photoId,
  ]) : "";
  const loadScope = useMemo(() => ({ services, scopeKey }), [services, scopeKey]);
  const [nearbyScope, setNearbyScope] = useState<typeof loadScope | null>(null);
  const [retainedScope, setRetainedScope] = useState<typeof loadScope | null>(null);
  const { url, error, retry, rejectImage } = useNativeActivityPhoto(
    nativePhoto, typeof IntersectionObserver === "undefined" || nearbyScope === loadScope
      || (retainOnScroll && retainedScope === loadScope),
  );
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const decodeFailed = url !== null && failedUrl === url;
  useEffect(() => {
    const target = anchor.current;
    if (!target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (retainOnScroll && document.visibilityState === "hidden") return;
      setNearbyScope(entries.some(entry => entry.isIntersecting) ? loadScope : null);
    }, { rootMargin: "200px" });
    const resetWhenHidden = () => {
      if (document.visibilityState === "hidden") {
        observer.disconnect();
        setNearbyScope(null);
        setRetainedScope(null);
      } else observer.observe(target);
    };
    if (!retainOnScroll || document.visibilityState !== "hidden") observer.observe(target);
    if (retainOnScroll) document.addEventListener("visibilitychange", resetWhenHidden);
    return () => {
      observer.disconnect();
      if (retainOnScroll) document.removeEventListener("visibilitychange", resetWhenHidden);
    };
  }, [loadScope, retainOnScroll]);
  useEffect(() => {
    if (error && retainOnScroll) setRetainedScope(null);
    // A removed/missing photo does not imply that the activity itself is inaccessible.
    if (error && typeof error === "object" && "code" in error && error.code === "functions/permission-denied") onAccessRevoked?.();
  }, [error, onAccessRevoked, retainOnScroll]);
  return <span ref={anchor} data-photo-state={error || decodeFailed ? "error" : url ? "ready" : "pending"} style={{ display: "block", width: "100%", height: "100%", minHeight: "var(--space-8)" }}>
    {url && !decodeFailed ? <img {...props} src={url} onLoad={event => {
      if (retainOnScroll && document.visibilityState !== "hidden") setRetainedScope(loadScope);
      props.onLoad?.(event);
    }} onError={event => {
      if (retainOnScroll) setRetainedScope(null);
      setFailedUrl(url);
      rejectImage(url);
      logClientError("NativeActivityPhotoImage.decode", new Error("activity-photo-image-decode-failed"), {}, services, viewer);
      props.onError?.(event);
    }} /> : error || decodeFailed ? <Text as="span" variant="caption" role="status">{t("publicDetail.photosFailed")}</Text> : <span role="status" aria-label={t("page.photoPreview")} />}
      {(error != null || decodeFailed) && retryable && <Button size="sm" variant="outline" onClick={() => { setFailedUrl(null); retry(); }}>{t("page.retry")}</Button>}
  </span>;
}
