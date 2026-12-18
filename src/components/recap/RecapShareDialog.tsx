import { loadShareCardImage } from "../../features/activity/share/activityShareCard";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { saveAs } from "file-saver";
import { Download, Image as ImageIcon, ImagePlus, Share2 } from "lucide-react";
import Modal from "../Modal";
import { Alert, Button, ImageChoiceGrid, Spinner, Text, ToggleButton, ToggleControls } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { useEmbeddedMode } from "../../embedded/EmbeddedNavigationContext";
import { MAX_SHARE_IMAGE_BYTES, useEmbeddedShareImage } from "../../embedded/shareImage";
import { debugLog, logClientError } from "../../services/errorLogger";
import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";
import type { YearRecap } from "../../utils/yearRecap";
import {
  canvasToPngBlob,
  drawRecapShareCard,
  fitRecapSharePng,
  loadRecapShareFonts,
  type RecapShareLabels,
  type RecapShareRatio,
} from "./recapShareCanvas";
import { DEFAULT_RECAP_BACKGROUND, RECAP_BACKGROUNDS, loadRecapBackground } from "./recapBackgrounds";
import "./RecapShareDialog.css";

/** 기기 사진 원본은 이 화면에서만 사용한다. 디코딩 메모리를 보호하기 위한 상한이다. */
const MAX_LOCAL_PHOTO_BYTES = 30 * 1024 * 1024;
const UPLOAD_ID = "upload";

interface RecapShareDialogProps {
  open: boolean;
  onClose: () => void;
  recap: YearRecap;
  labels: RecapShareLabels;
  year: number;
  uid: string;
  /** 내보내기(공유·저장) 허용 여부 — 앱 임베드에서 세션 승인이 풀리면 false */
  canExport: () => boolean;
  services: FirebaseServices;
}

interface Preview {
  blob: Blob;
  url: string;
  ratio: RecapShareRatio;
}

type ErrorKey = "render" | "share" | "hostShare" | "save" | "photoType" | "photoSize" | "photoOpen";

/**
 * 연간 기록 공유 카드 미리보기 (#2161, P2-4-3).
 *
 * 비율·배경을 고르면 카드를 다시 그린다. 앱 공유에는 완성된 카드만 전달한다.
 */
export default function RecapShareDialog({ open, onClose, recap, labels, year, uid, canExport, services }: RecapShareDialogProps) {
  const { t } = useTranslation("recap");
  const embedded = useEmbeddedMode();
  const hostShare = useEmbeddedShareImage();
  const [ratio, setRatio] = useState<RecapShareRatio>("square");
  const [backgroundId, setBackgroundId] = useState<string>(DEFAULT_RECAP_BACKGROUND.id);
  // 기기 사진은 URL 을 만들지 않고 비트맵으로만 들고 있는다 — 사용자 파일이 img src 로 흐르지 않게.
  const [uploadBitmap, setUploadBitmap] = useState<ImageBitmap | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [rendering, setRendering] = useState(false);
  const [backgroundMissing, setBackgroundMissing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [canShareFiles, setCanShareFiles] = useState(false);
  const generation = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);

  const presetSrc = backgroundId === UPLOAD_ID
    ? null
    : (RECAP_BACKGROUNDS.find((b) => b.id === backgroundId) ?? DEFAULT_RECAP_BACKGROUND).src;
  const fileName = `orider-recap-${year}-${ratio}.png`;
  const shareAvailable = Boolean(hostShare) || (!embedded && canShareFiles);
  const saveAvailable = !embedded;

  // 고른 비율·배경으로 카드를 다시 그린다. 늦게 끝난 이전 렌더는 세대 번호로 버린다.
  useEffect(() => {
    if (!open) return;
    const mine = ++generation.current;
    setRendering(true);
    void (async () => {
      try {
        const [background, brand] = await Promise.all([
          presetSrc ? loadRecapBackground(presetSrc) : Promise.resolve(uploadBitmap),
          loadShareCardImage("/brand/2026-12-15/lockup-en-reverse.svg"),
          loadRecapShareFonts(Object.values(labels).filter((v): v is string => typeof v === "string").join("") + "0123456789,.km…"),
        ]);
        if (mine !== generation.current) return;
        const canvas = drawRecapShareCard(recap, labels, ratio, background, brand);
        const blob = await canvasToPngBlob(canvas);
        if (mine !== generation.current) return;
        // 그리는 사이 앱 세션 승인이 풀렸으면 결과를 남기지 않는다.
        if (!blob || !canExport()) {
          replacePreview(null);
          if (!blob) setError("render");
          return;
        }
        replacePreview({ blob, url: URL.createObjectURL(blob), ratio });
        setBackgroundMissing(Boolean(presetSrc) && !background);
        const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
        setCanShareFiles(!embedded && typeof nav.share === "function" && nav.canShare?.({ files: [new File([blob], "recap.png", { type: "image/png" })] }) === true);
        debugLog("recapShare.rendered", { ratio, background: backgroundId, backgroundLoaded: Boolean(background), bytes: blob.size });
      } catch (err) {
        if (mine !== generation.current) return;
        replacePreview(null);
        setError("render");
        logClientError("RecapShareDialog.render", err, { year, ratio, background: backgroundId }, services);
      } finally {
        if (mine === generation.current) setRendering(false);
      }
    })();
    // canExport·services 는 호출 시점 값만 쓰면 되므로 다시 그리는 조건에서 뺀다.
  }, [open, ratio, presetSrc, uploadBitmap, recap, labels, embedded]);

  // 닫거나 떠날 때 blob URL 정리
  useEffect(() => () => {
    generation.current++;
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, []);
  useEffect(() => () => uploadBitmap?.close(), [uploadBitmap]);

  function replacePreview(next: Preview | null) {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = next?.url ?? null;
    setPreview(next);
  }

  const onPickPhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) { setError("photoType"); return; }
    if (file.size > MAX_LOCAL_PHOTO_BYTES) { setError("photoSize"); return; }
    // 브라우저가 못 여는 형식(예: 일부 HEIC)은 고르기 전에 걸러 이전 배경을 유지한다.
    let bitmap: ImageBitmap;
    try {
      if (typeof createImageBitmap !== "function") throw new Error("createImageBitmap unavailable");
      bitmap = await createImageBitmap(file);
    } catch (err) {
      setError("photoOpen");
      debugLog("recapShare.photoOpenFailed", { type: file.type, bytes: file.size, reason: String(err) });
      return;
    }
    setError(null);
    setUploadBitmap(bitmap);
    setBackgroundId(UPLOAD_ID);
    debugLog("recapShare.photoPicked", { type: file.type, bytes: file.size, width: bitmap.width, height: bitmap.height });
  };

  const share = async () => {
    if (!shareAvailable || !preview || sharing || !canExport()) return;
    const currentGeneration = generation.current;
    const isCurrent = () => generation.current === currentGeneration && canExport();
    setError(null);
    setSharing(true);
    try {
      if (hostShare) {
        const file = await fitRecapSharePng(preview.blob, MAX_SHARE_IMAGE_BYTES);
        if (!isCurrent()) return;
        await hostShare(file, uid, isCurrent);
        debugLog("recapShare.hostShared", { ratio: preview.ratio });
        return;
      }
      const file = new File([preview.blob], fileName, { type: "image/png" });
      await navigator.share({ files: [file], title: labels.title });
      debugLog("recapShare.shared", { ratio: preview.ratio });
    } catch (err) {
      if (hostShare) {
        if (isCurrent()) setError("hostShare");
        logClientError("RecapShareDialog.hostShare", new Error("App recap card share failed"),
          { code: firebaseDiagnosticCode(err), year, ratio: preview.ratio }, services);
      } else if (!(err instanceof DOMException && err.name === "AbortError")) {
        setError("share");
        logClientError("RecapShareDialog.share", err, { year, ratio: preview.ratio }, services);
      }
    } finally {
      setSharing(false);
    }
  };

  const save = () => {
    if (!saveAvailable || !preview || saving || !canExport()) return;
    setError(null);
    setSaving(true);
    try {
      saveAs(preview.blob, fileName);
      debugLog("recapShare.saved", { ratio: preview.ratio, fileName });
    } catch (err) {
      setError("save");
      logClientError("RecapShareDialog.save", err, { year, ratio: preview.ratio }, services);
    } finally {
      setSaving(false);
    }
  };

  const busy = sharing || saving;
  const ready = Boolean(preview) && !rendering;

  return (
    <Modal open={open} onClose={onClose} title={t("share.dialogTitle")} maxWidth="max-w-lg" busy={busy}>
      <div data-testid="P2-4-3" className="recap-share-dialog">
        <div data-testid="P2-4-3-1" className={`recap-share-preview recap-share-preview--${ratio}`} aria-busy={rendering || undefined}>
          {preview && <img src={preview.url} alt={t("share.previewAlt", { title: labels.title })} />}
          {rendering && <div className="recap-share-preview__busy" role="status" aria-label={t("share.rendering")}><Spinner size="lg" /></div>}
        </div>
        {backgroundMissing && <Text tone="tertiary" variant="bodySmall">{t("share.backgroundFallback")}</Text>}

        <div data-testid="P2-4-3-2">
          <Text as="p" variant="label" tone="secondary">{t("share.ratio")}</Text>
          <ToggleControls aria-label={t("share.ratio")}>
            <ToggleButton selected={ratio === "square"} onClick={() => setRatio("square")} disabled={busy}>{t("share.ratioSquare")}</ToggleButton>
            <ToggleButton selected={ratio === "story"} onClick={() => setRatio("story")} disabled={busy}>{t("share.ratioStory")}</ToggleButton>
          </ToggleControls>
        </div>

        <div data-testid="P2-4-3-3">
          <Text as="p" variant="label" tone="secondary">{t("share.background")}</Text>
          <ImageChoiceGrid
            className="recap-share-backgrounds"
            label={t("share.background")}
            value={backgroundId}
            disabled={busy}
            onChange={(id) => { setError(null); setBackgroundId(id); }}
            choices={[
              ...RECAP_BACKGROUNDS.map((b, i) => ({ id: b.id, src: b.thumb, label: t("share.backgroundOption", { index: i + 1 }) })),
              ...(uploadBitmap ? [{ id: UPLOAD_ID, label: t("share.myPhoto"), icon: <ImageIcon size={ICON_SIZE.md} aria-hidden="true" /> }] : []),
            ]}
            addAction={{ label: t("share.pickPhoto"), icon: <ImagePlus size={ICON_SIZE.md} aria-hidden="true" />, onClick: () => fileInput.current?.click() }}
          />
          <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => { void onPickPhoto(e); }} data-testid="P2-4-3-3-file" />
          <Text tone="tertiary" variant="bodySmall">{t(embedded ? "share.photoPrivacyApp" : "share.photoPrivacy")}</Text>
        </div>

        {embedded && !hostShare && <Alert variant="info">{t("share.appUpdateNeeded")}</Alert>}
        {error && <Alert data-testid="P2-4-3-5" variant="danger">{t(`share.error.${error}`)}</Alert>}

        <div data-testid="P2-4-3-4" className="recap-share-actions">
          {shareAvailable && (
            <Button variant="primary" leadingIcon={<Share2 size={ICON_SIZE.md} />} loading={sharing} disabled={!ready || saving} onClick={() => { void share(); }}>
              {t("share.shareAction")}
            </Button>
          )}
          {saveAvailable && (
            <Button variant={shareAvailable ? "secondary" : "primary"} leadingIcon={<Download size={ICON_SIZE.md} />} loading={saving} disabled={!ready || sharing} onClick={save}>
              {t("share.saveAction")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
