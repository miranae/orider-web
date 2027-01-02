import { standaloneText } from "../../i18n/standaloneText";
import { useEffect, useRef, useState } from "react";
import { Clipboard, Download, MessageSquareText, Pencil, Share2 } from "lucide-react";
import { LocalizedLink } from "../LocalizedLink";
import { useAuth } from "../../contexts/AuthContext";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useEmbeddedMode } from "../../embedded/EmbeddedNavigationContext";
import { MAX_SHARE_IMAGE_BYTES, useEmbeddedShareImage } from "../../embedded/shareImage";
import { logClientError } from "../../services/errorLogger";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";
import { fitRecapSharePng } from "../recap/recapShareCanvas";
import { Alert, Button, IconButton, Input, Textarea, buttonClass } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";

export interface RecipePublicCard {
  title: string;
  body: string;
  footer: string;
  kind?: "story" | "badge" | "load" | "diary" | "alert" | "log";
  kicker?: string;
  metrics?: { label: string; value: string }[];
  imageDataUrl?: string;
  imageAlt?: string;
}


function wrapCardText(text: string, width: number): string[] {
  const units = (value: string) => Array.from(value).reduce((sum, char) => sum + (/[\u0020-\u007e]/.test(char) ? 0.56 : 1), 0);
  return text.split("\n").flatMap((paragraph) => {
    if (!paragraph) return [""];
    const lines: string[] = [];
    let line = "";
    for (const token of paragraph.match(/\S+\s*|\s+/g) ?? []) {
      if (units(token.trimEnd()) <= width) {
        if (line && units(line + token.trimEnd()) > width) { lines.push(line.trimEnd()); line = ""; }
        line += line ? token : token.trimStart();
      } else {
        for (const char of Array.from(token)) {
          if (line && units(line + char) > width) { lines.push(line.trimEnd()); line = ""; }
          line += char;
        }
      }
    }
    if (line) lines.push(line.trimEnd());
    return lines;
  });
}

/** This component accepts only public fields; private diary text never enters an export. */
export function RecipeShareCard({ card, language, ready, onError }: {
  card: RecipePublicCard; language: string; ready: boolean; onError: (action: "copy" | "export") => void;
}) {
  // 앱 안(임베드)에서는 앱이 열 수 없는 게시판 글쓰기로 보내지 않는다(#1922).
  const inApp = useEmbeddedMode();
  // 앱 웹뷰는 `<a download>` 를 오류 없이 무시한다. 앱에서는 호스트가 여는 공유 창으로만 내보낸다.
  const hostShare = useEmbeddedShareImage();
  const { user } = useAuth();
  const services = useFirebaseServices();
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [draft, setDraft] = useState(card);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setDraft(card); setCopied(false); setEditing(false); }, [card, language]);
  const hasPhoto = Boolean(draft.imageDataUrl && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(draft.imageDataUrl));
  const artworkOffset = hasPhoto ? 380 : 0;
  const artworkHeight = 900 + artworkOffset;
  const editedFooter = standaloneText(language, "recipe_share_edited_by_rider_review_before_sharing");
  const preview = useRef<SVGSVGElement>(null);
  const title = draft.title.trim();
  const body = draft.body.trim();
  const lines = wrapCardText(body, 23);
  const titleLines = wrapCardText(title, 15);
  const contentFits = lines.length <= 7 && titleLines.length <= 2;
  const metricText = draft.metrics?.map((metric) => `${metric.label}: ${metric.value}`).join(" · ");
  const text = `${title}\n\n${metricText ? `${metricText}\n\n` : ""}${body}\n\n${draft.footer}\nO-Rider · orider.co.kr`;
  const valid = ready && Boolean(title && body) && contentFits;
  const copy = async () => {
    const viewer = services.auth?.currentUser;
    try {
      if (!navigator.clipboard) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch (reason) {
      logClientError("RecipeShareCard.copy", new Error("Recipe card copy failed"),
        { code: firebaseDiagnosticCode(reason) }, services, viewer);
      onError("copy");
    }
  };
  const download = async () => {
    if (!preview.current) return;
    setSaving(true);
    let url: string | undefined;
    const viewer = services.auth?.currentUser;
    // 실패 기록에는 단계와 크기만 남긴다. 카드 내용과 이미지는 넣지 않는다.
    let stage: "svg" | "image" | "canvas" | "fit" | "hostShare" | "download" = "svg";
    let bytes = 0;
    try {
      const svg = preview.current.cloneNode(true) as SVGSVGElement;
      svg.setAttribute("width", "720");
      svg.setAttribute("height", String(artworkHeight));
      const styles = getComputedStyle(preview.current);
      for (const element of [svg, ...svg.querySelectorAll("*")]) {
        for (const attribute of ["fill", "stroke"]) {
          const value = element.getAttribute(attribute);
          const token = value?.match(/^var\((--[^)]+)\)$/)?.[1];
          if (token) element.setAttribute(attribute, styles.getPropertyValue(token).trim());
        }
      }
      url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
      stage = "image";
      const image = new Image();
      await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = reject; image.src = url!; });
      stage = "canvas";
      const canvas = document.createElement("canvas");
      canvas.width = 1080; canvas.height = hasPhoto ? 1920 : 1350;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas unavailable");
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("Export failed")), "image/png"));
      bytes = blob.size;
      if (inApp) {
        stage = "hostShare";
        if (!hostShare || !user) throw new Error("App image share unavailable");
        stage = "fit";
        const file = await fitRecapSharePng(blob, MAX_SHARE_IMAGE_BYTES);
        bytes = file.size;
        stage = "hostShare";
        await hostShare(file, user.uid, () => mounted.current);
        return;
      }
      stage = "download";
      const link = document.createElement("a");
      const fileUrl = URL.createObjectURL(blob);
      link.href = fileUrl; link.download = "orider-ride-highlight.png"; link.click();
      window.setTimeout(() => URL.revokeObjectURL(fileUrl), 1000);
    } catch (reason) {
      logClientError("RecipeShareCard.export", new Error("Recipe card export failed"),
        { stage, code: firebaseDiagnosticCode(reason), bytes }, services, viewer, stage);
      if (mounted.current) onError("export");
    }
    finally { if (url) URL.revokeObjectURL(url); setSaving(false); }
  };
  // SVG text is escaped by React. Fixed line limits also keep PNG and live preview identical.
  const metrics = draft.metrics?.slice(0, 3) ?? [];
  const primary = metrics[0];
  const bodyStart = primary ? 565 : 407;
  const bodyLineHeight = Math.min(primary ? 28 : 38, (740 - bodyStart) / Math.max(lines.length, 1));
  const bodyFontSize = Math.min(primary ? 23 : 29, bodyLineHeight * 0.85);
  const titleFontSize = Math.min(37, 85 / Math.max(titleLines.length, 1));
  return <div className="recipe-share-card space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>
      <span>{ready ? (standaloneText(language, "recipe_share_public_highlight_private_diary_excluded")) : (standaloneText(language, "recipe_share_design_example_not_your_activity"))}</span>
      {ready && <IconButton size="md" variant="ghost" icon={<Pencil size={ICON_SIZE.md} />} aria-pressed={editing} onClick={() => setEditing(!editing)}
        aria-label={standaloneText(language, "recipe_share_edit_copy")} title={standaloneText(language, "recipe_share_edit_copy")} />}
    </div>
    <svg ref={preview} xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 720 ${artworkHeight}`} role="img" aria-label={title} className="mx-auto w-full max-w-md rounded-[var(--r-lg)]" fontFamily="sans-serif">
      <title>{title}</title><desc>{body}</desc>
      <rect width="720" height={artworkHeight} fill="var(--bg-1)" />
      <rect x="42" y="42" width="636" height={artworkHeight - 84} rx="8" fill="var(--bg-2)" stroke="var(--line)" />
      {hasPhoto && <image href={draft.imageDataUrl} x="42" y="146" width="636" height="350" preserveAspectRatio="xMidYMid slice" aria-label={draft.imageAlt ?? (standaloneText(language, "recipe_share_selected_ride_photo"))} />}
      <path d={`M80 146h560M80 ${748 + artworkOffset}h560`} stroke="var(--line)" />
      <text x="80" y="110" fill="var(--lime)" fontSize="25" fontWeight="800" letterSpacing="6">O-Rider</text>
      <text x="640" y="108" textAnchor="end" fill="var(--ink-3)" fontSize="13" letterSpacing="2">RIDE / REFLECT / REPEAT</text>
      <text x="80" y={190 + artworkOffset} fill="var(--ink-3)" fontSize="14" letterSpacing="3">{ready ? (draft.kicker ?? "MY RIDE HIGHLIGHT") : "DESIGN PREVIEW"}</text>
      {titleLines.slice(0, 2).map((line, index) => <text key={index} x="80" y={250 + artworkOffset + index * (titleFontSize + 8)} fill="var(--ink-0)" fontSize={titleFontSize} fontWeight="700">{line}</text>)}
      <rect x="80" y={(primary ? 325 : 355) + artworkOffset} width="48" height="5" rx="2" fill="var(--lime)" />
      {primary && <g>
        <text x="80" y={350 + artworkOffset} fill="var(--ink-3)" fontSize="16" letterSpacing="2">{primary.label}</text>
        <text x="76" y={438 + artworkOffset} fill="var(--ink-0)" fontSize={Math.min(88, 870 / Math.max(Array.from(primary.value).length, 1))} fontWeight="750" letterSpacing="-3">{primary.value}</text>
        {metrics.slice(1).map((metric, index) => <g key={metric.label}>
          <text x={80 + index * 290} y={480 + artworkOffset} fill="var(--ink-3)" fontSize="14" letterSpacing="1">{metric.label}</text>
          <text x={80 + index * 290} y={516 + artworkOffset} fill="var(--lime)" fontSize={Math.max(21, Math.min(30, 240 / Math.max(Array.from(metric.value).length, 1)))} textLength={Array.from(metric.value).length > 12 ? 260 : undefined} lengthAdjust="spacingAndGlyphs" fontWeight="650">{metric.value}</text>
        </g>)}
      </g>}
      {lines.slice(0, 7).map((line, index) => <text key={index} x="80" y={bodyStart + artworkOffset + index * bodyLineHeight} fill="var(--ink-2)" fontSize={bodyFontSize}>{line}</text>)}
      <text x="80" y={792 + artworkOffset} fill="var(--ink-3)" fontSize={Math.min(15, 540 / Math.max(Array.from(draft.footer).length, 1))}>{draft.footer}</text>
      <text x="80" y={825 + artworkOffset} fill="var(--ink-3)" fontSize="14" letterSpacing="2">orider.co.kr</text>
    </svg>
    {editing && <div className="grid gap-3">
      <label className="text-[length:var(--fs-sm)]" style={{ color: "var(--ink-2)" }}>{standaloneText(language, "recipe_share_title_30_characters")}<Input className="mt-1 w-full" maxLength={30} value={draft.title} onChange={(event) => { setDraft({ ...draft, title: event.target.value, footer: editedFooter }); setCopied(false); }} /></label>
      <label className="text-[length:var(--fs-sm)]" style={{ color: "var(--ink-2)" }}>{standaloneText(language, "recipe_share_public_copy_160_characters")}<Textarea className="mt-1 w-full" maxLength={160} rows={5} value={draft.body} onChange={(event) => { setDraft({ ...draft, body: event.target.value, footer: editedFooter }); setCopied(false); }} /></label>
      <p className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>{standaloneText(language, "recipe_share_check_that_your_edits_contain_no")}</p>
    </div>}
    {!contentFits && <p role="alert" className="text-[length:var(--fs-sm)]" style={{ color: "var(--rose)" }}>{standaloneText(language, "recipe_share_keep_the_title_within_2_lines")}</p>}
    {inApp && ready && !hostShare && <Alert variant="info">{standaloneText(language, "recipe_share_app_update_needed")}</Alert>}
    <div className="recipe-share-actions flex flex-wrap gap-2">
      <Button wrap size="sm" variant="secondary" disabled={!valid} leadingIcon={<Clipboard size={ICON_SIZE.md} />} onClick={() => void copy()}>{copied ? (standaloneText(language, "recipe_share_copied")) : (standaloneText(language, "recipe_share_copy_caption"))}</Button>
      {(!inApp || hostShare) && <Button wrap size="sm" variant="secondary" disabled={!valid} loading={saving} leadingIcon={inApp ? <Share2 size={ICON_SIZE.md} /> : <Download size={ICON_SIZE.md} />} onClick={() => void download()}>{standaloneText(language, inApp ? "recipe_share_share_image" : "recipe_share_save_png")}</Button>}
      {valid && !inApp && <LocalizedLink data-testid="E6-2-1" to="/community/board/write" state={{ postTemplate: { title, body: text } }} className={buttonClass({ variant: "primary", size: "sm", wrap: true })}><MessageSquareText size={ICON_SIZE.sm} />{standaloneText(language, "recipe_share_share_as_post")}</LocalizedLink>}
    </div>
  </div>;
}
