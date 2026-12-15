import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { doc, getDoc } from "firebase/firestore";
import { Download, Palette, Share2 } from "lucide-react";
import Modal from "../../../components/Modal";
import type { RecapShareRatio } from "../../../components/recap/recapShareCanvas";
import { DEFAULT_RECAP_BACKGROUND, RECAP_BACKGROUNDS, loadRecapBackground } from "../../../components/recap/recapBackgrounds";
import "../../../components/recap/RecapShareDialog.css";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { useEmbeddedMode } from "../../../embedded/EmbeddedNavigationContext";
import { useEmbeddedShareImage } from "../../../embedded/shareImage";
import { debugLog, logClientError } from "../../../services/errorLogger";
import { firebaseDiagnosticCode } from "../../../utils/firebaseErrors";
import { decodePolyline } from "../../../utils/polyline";
import { Alert, Button, ImageChoiceGrid, Spinner, Text, ToggleButton, ToggleControls } from "../../../theme/components";
import { ICON_SIZE } from "../../../theme/tokens/icon";
import { canvasToPng, downloadShareCard } from "../../activity/share/activityShareCard";
import { isShareCancellation, preferredStoreText } from "../../share/oriderShareText";
import { drawEventShareCard, shareEventImage, type EventShareCard } from "./eventShareCard";

/** 사진 없이 브랜드 그라데이션만 쓰는 배경 */
const PLAIN_ID = "plain";

type ErrorKey = "render" | "share" | "hostShare";

function canShareFile(blob: Blob) {
  const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
  try {
    return typeof nav.share === "function" && nav.canShare?.({ files: [new File([blob], "event.png", { type: "image/png" })] }) === true;
  } catch {
    return false;
  }
}

interface Props {
  card: EventShareCard;
  /** 화면이 경로를 갖고 있지 않으면 대화상자가 열릴 때 이 코스의 요약 경로를 한 번 읽는다. */
  courseId?: string;
  uid: string;
  eventId: string;
  onClose: () => void;
}

interface Preview {
  url: string;
  blob: Blob;
  ratio: RecapShareRatio;
  backgroundId: string;
  backgroundMissing: boolean;
}

/**
 * 이벤트 참가·완주 카드 미리보기(#2166). 비율·배경을 고른 뒤 「공유하기」(파일 공유가 되는 곳만)와
 * 「이미지 저장」으로 나눠 내보낸다. 앱 안에서는 크루 카드처럼 앱 공유 창으로만 보낸다.
 */
export default function EventShareCardDialog({ card: initialCard, courseId, uid, eventId, onClose }: Props) {
  // 화면이 다시 그려질 때마다 새 객체가 와도 카드를 다시 그리지 않도록 열린 순간의 내용을 쓴다.
  const [card] = useState(initialCard);
  const { t, i18n } = useTranslation("event");
  const { t: recapText } = useTranslation("recap");
  const services = useFirebaseServices();
  const embedded = useEmbeddedMode();
  const shareWithHost = useEmbeddedShareImage();
  const mounted = useRef(false);
  const [ratio, setRatio] = useState<RecapShareRatio>("square");
  const [backgroundId, setBackgroundId] = useState<string>(DEFAULT_RECAP_BACKGROUND.id);
  const [route, setRoute] = useState(card.route);
  const [routeSettled, setRouteSettled] = useState(Boolean(card.route?.length) || !courseId);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [sharing, setSharing] = useState(false);
  const [canShareFiles, setCanShareFiles] = useState(false);
  const language = i18n.resolvedLanguage ?? i18n.language;
  const viewer = services.auth.currentUser;
  const flow = card.kind === "finished" ? "completion" : "registration";

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // 경로는 꾸밈이다 — 못 읽어도 카드는 심볼로 그린다.
  useEffect(() => {
    if (routeSettled || !courseId) return;
    let cancelled = false;
    void getDoc(doc(services.firestore, "courses", courseId)).then(snapshot => {
      const polyline = snapshot.exists() ? snapshot.data().polyline : null;
      if (!cancelled && typeof polyline === "string" && polyline) setRoute(decodePolyline(polyline, 300));
    }).catch(reason => {
      debugLog("EventShareCardDialog.routeUnavailable", { eventId, code: firebaseDiagnosticCode(reason) });
    }).finally(() => { if (!cancelled) setRouteSettled(true); });
    return () => { cancelled = true; };
  }, [courseId, eventId, routeSettled, services.firestore]);

  const canExport = () => mounted.current && viewer?.uid === uid && !viewer.isAnonymous
    && services.auth.currentUser === viewer && (services.isSessionApproved?.(viewer) ?? true);
  const presetSrc = backgroundId === PLAIN_ID
    ? null
    : RECAP_BACKGROUNDS.find(background => background.id === backgroundId)?.src ?? null;

  useEffect(() => {
    if (!routeSettled) return;
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    void (async () => {
      let stage: "background" | "draw" | "encode" | "preview" = "background";
      try {
        // 기본 배경 사진은 같은 출처(public/)라 캔버스를 오염시키지 않는다. 못 불러오면 단색으로 계속.
        const background = presetSrc ? await loadRecapBackground(presetSrc) : null;
        if (signal.aborted) return;
        stage = "draw";
        const canvas = await drawEventShareCard({ ...card, route }, ratio, background, signal);
        stage = "encode";
        const blob = await canvasToPng(canvas, signal);
        if (signal.aborted) return;
        if (!blob) throw new Error("PNG encoding failed");
        // 그리는 사이 계정이 바뀌거나 앱 세션 승인이 풀렸으면 결과를 남기지 않는다(#2161 과 같음).
        if (!canExport()) {
          debugLog("EventShareCardDialog.renderDiscarded", { flow, ratio, background: backgroundId });
          return;
        }
        stage = "preview";
        url = URL.createObjectURL(blob);
        setPreview({ url, blob, ratio, backgroundId, backgroundMissing: Boolean(presetSrc) && !background });
        setCanShareFiles(canShareFile(blob));
        debugLog("EventShareCardDialog.rendered", { flow, ratio, background: backgroundId, route: Boolean(route?.length), bytes: blob.size });
      } catch {
        if (!signal.aborted) {
          logClientError("EventShareCardDialog.render", new Error("Event card preview generation failed"),
            { stage, flow, ratio, background: backgroundId, eventId }, services, viewer);
          setError("render");
        }
      }
    })();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [card, route, routeSettled, ratio, backgroundId, presetSrc, services, viewer]);

  const currentPreview = preview?.ratio === ratio && preview.backgroundId === backgroundId ? preview : null;
  const fileName = `orider-${card.kind}-${ratio}.png`;
  // 앱 안에서는 웹 다운로드·Web Share 가 동작하지 않는다 — 앱이 공유 창을 열어 주면 그 경로로만 보낸다.
  const shareAvailable = Boolean(shareWithHost) || (!embedded && canShareFiles);
  const saveAvailable = !embedded;

  async function share() {
    if (!currentPreview || sharing || !canExport()) return;
    setError(null);
    setSharing(true);
    try {
      if (shareWithHost) {
        try {
          await shareWithHost(currentPreview.blob, uid, canExport);
          debugLog("EventShareCardDialog.hostShared", { flow, ratio, background: backgroundId, bytes: currentPreview.blob.size });
        } catch (reason) {
          logClientError("EventShareCardDialog.hostShare", new Error("App event card share failed"),
            { code: firebaseDiagnosticCode(reason), flow, ratio, background: backgroundId, eventId }, services, viewer);
          if (canExport()) setError("hostShare");
        }
      } else {
        const file = new File([currentPreview.blob], fileName, { type: "image/png" });
        const result = await shareEventImage(file, card.eventName, { text: preferredStoreText(language) });
        debugLog("EventShareCardDialog.shared", { flow, ratio, background: backgroundId, result });
      }
    } catch (reason) {
      if (!isShareCancellation(reason)) {
        logClientError("EventShareCardDialog.share", new Error("Event card file share failed"), { flow, ratio, eventId }, services, viewer);
        setError("share");
      }
    } finally {
      setSharing(false);
    }
  }

  function download() {
    if (!currentPreview || !canExport()) return;
    setError(null);
    try {
      downloadShareCard(currentPreview.blob, fileName);
      debugLog("EventShareCardDialog.saved", { flow, ratio, background: backgroundId, bytes: currentPreview.blob.size });
    } catch {
      logClientError("EventShareCardDialog.download", new Error("Event card download failed"), { flow, ratio, eventId }, services, viewer);
      setError("share");
    }
  }

  const rendering = !currentPreview && error !== "render";
  return (
    <Modal open onClose={onClose} title={t(`shareCard.${flow}`)} maxWidth="max-w-lg" busy={sharing}>
      <div data-testid="EV-SC" className="recap-share-dialog">
        <div data-testid="EV-SC-1" className={`recap-share-preview recap-share-preview--compact recap-share-preview--${ratio}`} aria-busy={rendering || undefined}>
          {currentPreview && <img src={currentPreview.url} alt={recapText("share.previewAlt", { title: card.eventName })} />}
          {rendering && <div className="recap-share-preview__busy" role="status" aria-label={recapText("share.rendering")}><Spinner size="lg" /></div>}
        </div>
        <ToggleControls data-testid="EV-SC-2" aria-label={recapText("share.ratio")}>
          <ToggleButton selected={ratio === "square"} disabled={sharing} onClick={() => { if (ratio !== "square") { setError(null); setRatio("square"); } }}>{recapText("share.ratioSquare")}</ToggleButton>
          <ToggleButton selected={ratio === "story"} disabled={sharing} onClick={() => { if (ratio !== "story") { setError(null); setRatio("story"); } }}>{recapText("share.ratioStory")}</ToggleButton>
        </ToggleControls>
        <div data-testid="EV-SC-3">
          <Text as="p" variant="label" tone="secondary">{recapText("share.background")}</Text>
          <ImageChoiceGrid
            className="recap-share-backgrounds"
            label={recapText("share.background")}
            value={backgroundId}
            disabled={sharing}
            onChange={(id) => { if (id !== backgroundId) { setError(null); setBackgroundId(id); } }}
            choices={[
              { id: PLAIN_ID, label: t("shareCard.plainBackground"), icon: <Palette size={ICON_SIZE.md} aria-hidden="true" /> },
              ...RECAP_BACKGROUNDS.map((background, index) => ({
                id: background.id, src: background.thumb, label: recapText("share.backgroundOption", { index: index + 1 }),
              })),
            ]}
          />
          {currentPreview?.backgroundMissing && <Text tone="tertiary" variant="bodySmall">{recapText("share.backgroundFallback")}</Text>}
        </div>
        {embedded && !shareWithHost && <Alert data-testid="EV-SC-6" variant="info">{t("shareCard.appUpdateNeeded")}</Alert>}
        {error && <Alert data-testid="EV-SC-5" variant="danger">{t(`shareCard.error.${error}`)}</Alert>}
        <div data-testid="EV-SC-4" className="recap-share-actions">
          {saveAvailable && (
            <Button variant={shareAvailable ? "secondary" : "primary"} leadingIcon={<Download size={ICON_SIZE.md} />} disabled={!currentPreview || sharing} onClick={download}>
              {recapText("share.saveAction")}
            </Button>
          )}
          {shareAvailable && (
            <Button variant="primary" leadingIcon={<Share2 size={ICON_SIZE.md} />} loading={sharing} disabled={!currentPreview} onClick={() => { void share(); }}>
              {recapText("share.shareAction")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
