import { trackClubJourney } from "../../group/trackClubJourney";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { Download, Image as ImageIcon, ImagePlus, Palette, Share2 } from "lucide-react";
import Modal from "../../../components/Modal";
import type { RecapShareRatio } from "../../../components/recap/recapShareCanvas";
import { DEFAULT_RECAP_BACKGROUND, RECAP_BACKGROUNDS, loadRecapBackground } from "../../../components/recap/recapBackgrounds";
import "../../../components/recap/RecapShareDialog.css";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { useEmbeddedMode } from "../../../embedded/EmbeddedNavigationContext";
import { useEmbeddedShareImage } from "../../../embedded/shareImage";
import { useLocalizedNavigate } from "../../../hooks/useLocalizedNavigate";
import { debugLog, logClientError } from "../../../services/errorLogger";
import { firebaseDiagnosticCode } from "../../../utils/firebaseErrors";
import type { ClubMeetingRecap } from "../../../services/clubMeetings";
import { Alert, Button, ImageChoiceGrid, Spinner, Text, ToggleButton, ToggleControls } from "../../../theme/components";
import { ICON_SIZE } from "../../../theme/tokens/icon";
import { canvasToPng, downloadShareCard } from "../../activity/share/activityShareCard";
import { shareEventImage } from "../../event/share/eventShareCard";
import { isShareCancellation, preferredStoreText } from "../../share/oriderShareText";
import { drawMeetingRecapCard } from "./meetingRecapCard";

const MAX_LOCAL_PHOTO_BYTES = 30 * 1024 * 1024;
/** 사진 없이 브랜드 그라데이션만 쓰는 배경 */
const PLAIN_ID = "plain";
/** 기기에서 고른 사진 — 이 화면에서만 그리고 앱 전달용 저장소에 올리지 않는다 */
const UPLOAD_ID = "upload";

type ErrorKey = "render" | "share" | "hostShare" | "photoType" | "photoSize" | "photoOpen";

function canShareFile(blob: Blob) {
  const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
  try {
    return typeof nav.share === "function" && nav.canShare?.({ files: [new File([blob], "crew.png", { type: "image/png" })] }) === true;
  } catch {
    return false;
  }
}

interface Props {
  recap: ClubMeetingRecap;
  eventId: string;
  uid: string;
  ownActivityId?: string;
  publicClubUrl?: string;
  onClose: () => void;
}

interface Preview {
  url: string;
  blob: Blob;
  ratio: RecapShareRatio;
  backgroundId: string;
  photo: ImageBitmap | null;
  backgroundMissing: boolean;
}

export default function MeetingRecapShareDialog({ recap, eventId, uid, ownActivityId, publicClubUrl, onClose }: Props) {
  const { t, i18n } = useTranslation("clubMeeting");
  const { t: recapText } = useTranslation("recap");
  const services = useFirebaseServices();
  const embedded = useEmbeddedMode();
  const shareWithHost = useEmbeddedShareImage();
  const navigate = useLocalizedNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const photoRequest = useRef(0);
  const [ratio, setRatio] = useState<RecapShareRatio>("square");
  // 성과카드(#2161)처럼 첫 기본 사진으로 시작한다.
  const [backgroundId, setBackgroundId] = useState<string>(DEFAULT_RECAP_BACKGROUND.id);
  // 기기 사진은 URL 을 만들지 않고 비트맵으로만 든다 — 사용자 파일이 img src 로 흐르지 않게(#2161 과 같음).
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [sharing, setSharing] = useState(false);
  const [canShareFiles, setCanShareFiles] = useState(false);
  const ownNameOnly = recap.nameOnlyRiders.some(rider => rider.uid === uid);
  const language = i18n.resolvedLanguage ?? i18n.language;
  const viewer = services.auth.currentUser;
  const labels = useMemo(() => {
    const date = new Date(`${recap.meeting.date}T00:00:00Z`);
    const number = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
    const { distanceMedian, elevationMedian, count } = recap.headline ?? {};
    return {
      date: Number.isFinite(date.getTime())
        ? new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone: "UTC" }).format(date)
        : recap.meeting.date,
      together: t("crewCard.together", { count: recap.verifiedCount }),
      basis: t("crewCard.publicBasis", { count: count ?? 0 }),
      distance: distanceMedian == null ? undefined : t("crewCard.distance", { value: number.format(distanceMedian / 1000) }),
      elevation: elevationMedian == null ? undefined : t("crewCard.elevation", { value: number.format(elevationMedian) }),
    };
  }, [language, recap, t]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; photoRequest.current++; };
  }, []);
  useEffect(() => () => { photo?.close(); }, [photo]);
  const canExport = () => mounted.current && viewer?.uid === uid && !viewer.isAnonymous
    && services.auth.currentUser === viewer && (services.isSessionApproved?.(viewer) ?? true);
  const presetSrc = backgroundId === PLAIN_ID || backgroundId === UPLOAD_ID
    ? null
    : RECAP_BACKGROUNDS.find(background => background.id === backgroundId)?.src ?? null;
  const uploadPhoto = backgroundId === UPLOAD_ID ? photo : null;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    void (async () => {
      let stage: "background" | "draw" | "encode" | "preview" = "background";
      try {
        // 기본 배경 사진은 웹과 같은 출처(public/)라 캔버스를 오염시키지 않는다. 못 불러오면 단색으로 계속.
        const background = presetSrc ? await loadRecapBackground(presetSrc) : uploadPhoto;
        if (signal.aborted) return;
        stage = "draw";
        const canvas = await drawMeetingRecapCard(recap, labels, ratio, background, signal);
        stage = "encode";
        const blob = await canvasToPng(canvas, signal);
        if (signal.aborted) return;
        if (!blob) throw new Error("PNG encoding failed");
        // 그리는 사이 계정이 바뀌거나 앱 세션 승인이 풀렸으면 결과를 남기지 않는다(#2161 과 같음).
        if (!canExport()) {
          debugLog("MeetingRecapShareDialog.renderDiscarded", { ratio, background: backgroundId });
          return;
        }
        stage = "preview";
        url = URL.createObjectURL(blob);
        const backgroundMissing = Boolean(presetSrc) && !background;
        setPreview({ url, blob, ratio, backgroundId, photo: uploadPhoto, backgroundMissing });
        setCanShareFiles(canShareFile(blob));
        debugLog("MeetingRecapShareDialog.rendered", { ratio, background: backgroundId, backgroundMissing, bytes: blob.size });
      } catch {
        if (!signal.aborted) {
          logClientError("MeetingRecapShareDialog.render", new Error("Crew card preview generation failed"),
            { stage, ratio, background: backgroundId }, services, viewer);
          setError("render");
        }
      }
    })();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [recap, labels, ratio, backgroundId, presetSrc, uploadPhoto, services, viewer]);

  async function pickPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const request = ++photoRequest.current;
    if (!file.type.startsWith("image/")) { setError("photoType"); return; }
    if (file.size > MAX_LOCAL_PHOTO_BYTES) { setError("photoSize"); return; }
    try {
      // 브라우저가 못 여는 형식(예: 일부 HEIC)은 여기서 걸러 이전 배경을 유지한다.
      if (typeof createImageBitmap !== "function") throw new Error("createImageBitmap unavailable");
      const bitmap = await createImageBitmap(file);
      if (request !== photoRequest.current) { bitmap.close(); return; }
      setError(null);
      setPhoto(bitmap);
      setBackgroundId(UPLOAD_ID);
      debugLog("MeetingRecapShareDialog.photoPicked", { type: file.type, bytes: file.size, width: bitmap.width, height: bitmap.height });
    } catch {
      if (request === photoRequest.current) {
        debugLog("MeetingRecapShareDialog.photoDecodeFailed", { type: file.type, bytes: file.size });
        setError("photoOpen");
      }
    }
  }

  const currentPreview = preview?.ratio === ratio && preview.backgroundId === backgroundId && preview.photo === uploadPhoto
    ? preview : null;
  const fileName = `orider-crew-${ratio}.png`;
  // 앱 안에서는 웹 다운로드·Web Share 가 동작하지 않는다(앱 웹뷰에 다운로드 처리가 없음). 앱이 공유 창을
  // 열어 주면(host.shareImage.v1) 기기 사진 카드까지 모두 그 경로로 보낸다 — 본인만 읽는 경로에 잠시 올렸다 지운다.
  const hostShare = shareWithHost;
  const shareAvailable = Boolean(hostShare) || (!embedded && canShareFiles);
  const saveAvailable = !embedded;

  async function share() {
    if (!currentPreview || sharing || !canExport()) return;
    setError(null);
    setSharing(true);
    try {
      if (hostShare) {
        try {
          await hostShare(currentPreview.blob, uid, canExport, { cardKind: "crew", eventId });
          debugLog("MeetingRecapShareDialog.hostShared", { ratio, background: backgroundId, bytes: currentPreview.blob.size });
        } catch (reason) {
          logClientError("MeetingRecapShareDialog.hostShare", new Error("App crew card share failed"),
            { code: firebaseDiagnosticCode(reason), ratio, background: backgroundId, bytes: currentPreview.blob.size }, services, viewer);
          // 앱 안에서는 다운로드 대체가 동작하지 않으므로 다시 시도하도록 안내만 한다.
          if (canExport()) setError("hostShare");
        }
      } else {
        const file = new File([currentPreview.blob], fileName, { type: "image/png" });
        const result = await shareEventImage(file, recap.meeting.title, {
          text: publicClubUrl ?? preferredStoreText(language),
        });
        if (result === "shared") trackClubJourney(services, "club_meeting_crew_card_share", { surface: "web" });
        debugLog("MeetingRecapShareDialog.shared", { ratio, background: backgroundId, result });
      }
    } catch (reason) {
      if (!isShareCancellation(reason)) {
        logClientError("MeetingRecapShareDialog.share", new Error("Crew card file share failed"),
          { ratio }, services, viewer);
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
      debugLog("MeetingRecapShareDialog.saved", { ratio, background: backgroundId, bytes: currentPreview.blob.size });
    }
    catch {
      logClientError("MeetingRecapShareDialog.download", new Error("Crew card download failed"),
        { ratio }, services, viewer);
      setError("share");
    }
  }

  const rendering = !currentPreview && error !== "render";
  const previewAlt = recapText("share.previewAlt", { title: recap.meeting.title });
  const visibilityPath = ownActivityId ? `/activity/${encodeURIComponent(ownActivityId)}/edit#activity-visibility` : null;
  return (
    <Modal open onClose={onClose} title={t("crewCard.title")} maxWidth="max-w-lg" busy={sharing}>
      <div data-testid="CM-CC" className="recap-share-dialog">
        <div data-testid="CM-CC-1" className={`recap-share-preview recap-share-preview--compact recap-share-preview--${ratio}`} aria-busy={rendering || undefined}>
          {currentPreview && <img src={currentPreview.url} alt={previewAlt} />}
          {rendering && <div className="recap-share-preview__busy" role="status" aria-label={recapText("share.rendering")}><Spinner size="lg" /></div>}
        </div>
        <ToggleControls data-testid="CM-CC-2" aria-label={recapText("share.ratio")}>
          <ToggleButton selected={ratio === "square"} disabled={sharing} onClick={() => { if (ratio !== "square") { setError(null); setRatio("square"); } }}>{recapText("share.ratioSquare")}</ToggleButton>
          <ToggleButton selected={ratio === "story"} disabled={sharing} onClick={() => { if (ratio !== "story") { setError(null); setRatio("story"); } }}>{recapText("share.ratioStory")}</ToggleButton>
        </ToggleControls>
        <div data-testid="CM-CC-3">
          <Text as="p" variant="label" tone="secondary">{recapText("share.background")}</Text>
          <ImageChoiceGrid
            className="recap-share-backgrounds"
            label={recapText("share.background")}
            value={backgroundId}
            disabled={sharing}
            onChange={(id) => { if (id !== backgroundId) { photoRequest.current++; setError(null); setBackgroundId(id); } }}
            choices={[
              { id: PLAIN_ID, label: t("crewCard.plainBackground"), icon: <Palette size={ICON_SIZE.md} aria-hidden="true" /> },
              ...RECAP_BACKGROUNDS.map((background, index) => ({
                id: background.id, src: background.thumb, label: recapText("share.backgroundOption", { index: index + 1 }),
              })),
              ...(photo ? [{ id: UPLOAD_ID, label: recapText("share.myPhoto"), icon: <ImageIcon size={ICON_SIZE.md} aria-hidden="true" /> }] : []),
            ]}
            addAction={{ label: recapText("share.pickPhoto"), icon: <ImagePlus size={ICON_SIZE.md} aria-hidden="true" />, onClick: () => fileInput.current?.click() }}
          />
          <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => { void pickPhoto(e); }} data-testid="CM-CC-3-file" />
          {currentPreview?.backgroundMissing && <Text tone="tertiary" variant="bodySmall">{recapText("share.backgroundFallback")}</Text>}
          <Text variant="bodySmall" tone="secondary">{t(embedded ? "crewCard.photoPrivacyApp" : "crewCard.photoPrivacy")}</Text>
        </div>
        {ownNameOnly && (visibilityPath
          ? <Button wrap align="start" variant="ghost" onClick={() => { onClose(); navigate(visibilityPath); }}>{t("crewCard.ownNameOnly")}</Button>
          : <Text variant="bodySmall">{t("crewCard.ownNameOnly")}</Text>)}
        {embedded && !shareWithHost && <Alert data-testid="CM-CC-6" variant="info">{t("crewCard.appUpdateNeeded")}</Alert>}
        {error && <Alert data-testid="CM-CC-5" variant="danger">{error.startsWith("photo") ? recapText(`share.error.${error}`) : t(`crewCard.error.${error}`)}</Alert>}
        <div data-testid="CM-CC-4" className="recap-share-actions">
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
