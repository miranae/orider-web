import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useProfileAvatarLoadError, useProfileAvatarDisplayUrl } from "../hooks/useProfileAvatarDisplayUrl";
import { LocalizedLink as Link } from "./LocalizedLink";
// 옅은 색 바탕 + 본문 글자색 — 토큰이 테마를 따라가 밝은·어두운 화면에서 모두 읽힌다(#2493).
const COLORS = [
  "bg-[color-mix(in_oklch,var(--lime)_24%,var(--bg-1))] text-[var(--ink-0)]",
  "bg-[color-mix(in_oklch,var(--aqua)_24%,var(--bg-1))] text-[var(--ink-0)]",
  "bg-[color-mix(in_oklch,var(--violet)_24%,var(--bg-1))] text-[var(--ink-0)]",
  "bg-[color-mix(in_oklch,var(--rose)_24%,var(--bg-1))] text-[var(--ink-0)]",
  "bg-[color-mix(in_oklch,var(--amber)_24%,var(--bg-1))] text-[var(--ink-0)]",
  "bg-[color-mix(in_oklch,var(--color-success)_24%,var(--bg-1))] text-[var(--ink-0)]",
  "bg-[color-mix(in_oklch,color-mix(in_oklch,var(--violet),var(--aqua))_24%,var(--bg-1))] text-[var(--ink-0)]",
];

function colorFor(name: string) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return COLORS[Math.abs(hash) % COLORS.length];
}

interface AvatarProps {
  name?: string | null;
  imageUrl?: string | null;
  size?: "sm" | "md" | "lg" | "xl" | 40 | 72;
  userId?: string;
  className?: string;
  /** 44px 터치 타깃 확장 — 아바타가 겹쳐 쌓이는 스택에서는 false 로 꺼서 이웃 타깃 가림 방지 */
  tapTarget?: boolean;
}

const SIZES = {
  40: "w-10 h-10 text-[length:var(--fs-sm)]",
  72: "w-[4.5rem] h-[4.5rem] text-[length:var(--fs-2xl)]",
  sm: "w-7 h-7 text-[length:var(--fs-xs)]",
  md: "w-9 h-9 text-[length:var(--fs-sm)]",
  lg: "w-12 h-12 text-[length:var(--fs-md)]",
  xl: "w-20 h-20 text-[length:var(--fs-2xl)]",
};

export default function Avatar({
  name,
  imageUrl,
  size = "md",
  userId,
  className = "",
  tapTarget = true,
}: AvatarProps) {
  const { t } = useTranslation("common");
  const src = useProfileAvatarDisplayUrl(imageUrl);
  const reportProfileAvatarLoadError = useProfileAvatarLoadError();
  const [failed, setFailed] = useState<string>();
  const displayName = typeof name === "string" && name.trim() ? name : t("label.rider");
  const sizeClass = SIZES[size];
  const inner = src && src !== failed ? (
    <img
      src={src}
      alt={displayName}
      loading="lazy"
      decoding="async"
      onError={() => {
        reportProfileAvatarLoadError(imageUrl);
        setFailed(src);
      }}
      className={`${sizeClass} rounded-full object-cover ${className}`}
    />
  ) : (
    <div
      className={`${sizeClass} rounded-full flex items-center justify-center font-semibold ${colorFor(displayName)} ${className}`}
    >
      {displayName.trim().charAt(0).toUpperCase()}
    </div>
  );

  if (userId) {
    return (
      <Link to={`/athlete/${userId}`} className={`flex-shrink-0${tapTarget ? " ds-tap-target" : ""}`}>
        {inner}
      </Link>
    );
  }
  return inner;
}
