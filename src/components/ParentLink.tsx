import { ChevronLeft } from "lucide-react";
import type { MouseEventHandler } from "react";
import { useEmbeddedMode } from "../embedded/EmbeddedNavigationContext";
import { buttonClass } from "../theme/components";
import { ICON_SIZE } from "../theme/tokens/icon";
import { LocalizedLink } from "./LocalizedLink";

interface ParentLinkProps {
  /** 상위 화면의 고정 경로 — 주소로 바로 들어와도 동작하도록 history 를 쓰지 않는다. */
  to: string;
  /** 상위 화면 이름. */
  label: string;
  /** 앱 임베드에서는 뒤로가기를 앱이 맡아 숨긴다. 호스트가 못 맡는 화면만 true. */
  showInEmbed?: boolean;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
}

/** 하위·생성 화면의 제목 위에 두는 상위 화면 링크(#2465). */
export default function ParentLink({ to, label, showInEmbed = false, onClick }: ParentLinkProps) {
  const embedded = useEmbeddedMode();
  if (embedded && !showInEmbed) return null;
  return (
    <div data-testid="parent-link">
      <LocalizedLink to={to} onClick={onClick} className={buttonClass({ variant: "ghost", size: "sm", flush: "start" })}>
        <ChevronLeft size={ICON_SIZE.sm} aria-hidden="true" />
        {label}
      </LocalizedLink>
    </div>
  );
}
