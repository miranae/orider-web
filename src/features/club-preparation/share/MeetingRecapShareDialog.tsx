import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { Download, ImagePlus, Share2 } from "lucide-react";
import Modal from "../../../components/Modal";
import type { RecapShareRatio } from "../../../components/recap/recapShareCanvas";
import "../../../components/recap/RecapShareDialog.css";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { useEmbeddedMode } from "../../../embedded/EmbeddedNavigationContext";
import { useEmbeddedShareImage } from "../../../embedded/shareImage";
import { useLocalizedNavigate } from "../../../hooks/useLocalizedNavigate";
import { debugLog, logClientError } from "../../../services/errorLogger";
import { firebaseDiagnosticCode } from "../../../utils/firebaseErrors";
import type { ClubMeetingRecap } from "../../../services/clubMeetings";
import { Alert, Button, Spinner, Stack, Text, ToggleButton, ToggleControls } from "../../../theme/components";
import { ICON_SIZE } from "../../../theme/tokens/icon";
import { canvasToPng, downloadShareCard } from "../../activity/share/activityShareCard";
import { shareEventImage } from "../../event/share/eventShareCard";
import { isShareCancellation, preferredStoreText } from "../../share/oriderShareText";
import { drawMeetingRecapCard } from "./meetingRecapCard";

const MAX_LOCAL_PHOTO_BYTES = 30 * 1024 * 1024;

interface Props {
  recap: ClubMeetingRecap;
  uid: string;
  ownActivityId?: string;
  publicClubUrl?: string;
  onClose: () => void;
}

interface Preview {
  url: string;
  blob: Blob;
  ratio: RecapShareRatio;
  photo: ImageBitmap | null;
}

export default function MeetingRecapShareDialog({ recap, uid, ownActivityId, publicClubUrl, onClose }: Props) {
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
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<"render" | "photo" | "share" | "hostShare" | null>(null);
  const [sharing, setSharing] = useState(false);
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
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    void (async () => {
      let stage: "draw" | "encode" | "preview" = "draw";
      try {
        const canvas = await drawMeetingRecapCard(recap, labels, ratio, photo, signal);
        stage = "encode";
        const blob = await canvasToPng(canvas, signal);
        if (signal.aborted) return;
        if (!blob) throw new Error("PNG encoding failed");
        stage = "preview";
        url = URL.createObjectURL(blob);
        setPreview({ url, blob, ratio, photo });
      } catch {
        if (!signal.aborted) {
          logClientError("MeetingRecapShareDialog.render", new Error("Crew card preview generation failed"),
            { stage, ratio, hasPhoto: !!photo }, services, viewer);
          setError("render");
        }
      }
    })();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [recap, labels, ratio, photo, services, viewer]);

  async function pickPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const request = ++photoRequest.current;
    if (!file.type.startsWith("image/") || file.size > MAX_LOCAL_PHOTO_BYTES) { setError("photo"); return; }
    try {
      const bitmap = await createImageBitmap(file);
      if (request !== photoRequest.current) { bitmap.close(); return; }
      setError(null);
      setPhoto(bitmap);
    } catch {
      if (request === photoRequest.current) {
        debugLog("MeetingRecapShareDialog.photoDecodeFailed", { bytes: file.size });
        setError("photo");
      }
    }
  }

  const canExport = () => mounted.current && viewer?.uid === uid && !viewer.isAnonymous
    && services.auth.currentUser === viewer && (services.isSessionApproved?.(viewer) ?? true);
  const currentPreview = preview?.ratio === ratio && preview.photo === photo ? preview : null;
  const fileName = `orider-crew-${ratio}.png`;

  async function share() {
    if (!currentPreview || sharing || !canExport()) return;
    setError(null);
    setSharing(true);
    try {
      if (shareWithHost && !currentPreview.photo) {
        try {
          await shareWithHost(currentPreview.blob, uid, canExport);
        } catch (reason) {
          logClientError("MeetingRecapShareDialog.hostShare", new Error("App crew card share failed"),
            { code: firebaseDiagnosticCode(reason), ratio }, services, viewer);
          if (canExport()) {
            downloadShareCard(currentPreview.blob, fileName);
            setError("hostShare");
          }
        }
      } else {
        const file = new File([currentPreview.blob], fileName, { type: "image/png" });
        await shareEventImage(file, recap.meeting.title, {
          text: publicClubUrl ?? preferredStoreText(language),
          downloadOnly: embedded && !shareWithHost,
        });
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
    try { downloadShareCard(currentPreview.blob, fileName); }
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
      <div className="recap-share-dialog">
        <div className={`recap-share-preview recap-share-preview--compact recap-share-preview--${ratio}`} aria-busy={rendering || undefined}>
          {currentPreview && <img src={currentPreview.url} alt={previewAlt} />}
          {rendering && <div className="recap-share-preview__busy" role="status" aria-label={recapText("share.rendering")}><Spinner size="lg" /></div>}
        </div>
        <ToggleControls aria-label={recapText("share.ratio")}>
          <ToggleButton selected={ratio === "square"} disabled={sharing} onClick={() => { if (ratio !== "square") { setError(null); setRatio("square"); } }}>{recapText("share.ratioSquare")}</ToggleButton>
          <ToggleButton selected={ratio === "story"} disabled={sharing} onClick={() => { if (ratio !== "story") { setError(null); setRatio("story"); } }}>{recapText("share.ratioStory")}</ToggleButton>
        </ToggleControls>
        <Stack gap="var(--space-2)">
          <Stack direction="row" gap="var(--space-2)" wrap>
            <Button size="sm" variant="outline" leadingIcon={<ImagePlus size={ICON_SIZE.sm} />} disabled={sharing}
              onClick={() => fileInput.current?.click()}>{recapText("share.pickPhoto")}</Button>
            {photo && <Button size="sm" variant="ghost" disabled={sharing}
              onClick={() => { photoRequest.current++; setError(null); setPhoto(null); }}>{t("crewCard.removePhoto")}</Button>}
          </Stack>
          <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => { void pickPhoto(e); }} />
          <Text variant="bodySmall" tone="secondary">{t("crewCard.photoPrivacy")}</Text>
        </Stack>
        {ownNameOnly && (visibilityPath
          ? <Button wrap align="start" variant="ghost" onClick={() => { onClose(); navigate(visibilityPath); }}>{t("crewCard.ownNameOnly")}</Button>
          : <Text variant="bodySmall">{t("crewCard.ownNameOnly")}</Text>)}
        {error && <Alert variant="danger">{t(`crewCard.error.${error}`)}</Alert>}
        <div className="recap-share-actions">
          <Button variant="secondary" leadingIcon={<Download size={ICON_SIZE.md} />} disabled={!currentPreview || sharing} onClick={download}>
            {recapText("share.saveAction")}
          </Button>
          <Button variant="primary" leadingIcon={<Share2 size={ICON_SIZE.md} />} loading={sharing} disabled={!currentPreview} onClick={() => { void share(); }}>
            {recapText("share.shareAction")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
