import SportIcon from "../common/SportIcon";
import { LocalizedLink as Link } from "../LocalizedLink";
import { Triangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../contexts/AuthContext";
import { useGroupMemberRole } from "../../hooks/useGroup";
import type { ReactNode } from "react";
import type { Group, GroupKind } from "@shared/types";
import { Button, Card, Chip, Text, buttonClass } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";

interface GroupCardProps {
  group: Pick<Group, "id" | "name"> & Partial<Group> & { isLeader?: boolean };
  showJoinButton?: boolean;
  showMyRole?: boolean;
  onJoin?: () => void;
  joining?: boolean;
  joinPending?: boolean;
  /** 내 클럽 목록을 다시 읽는 중 — 이미 가입한 클럽일 수 있어 가입 버튼을 잠근다(#1558). */
  joinChecking?: boolean;
  /** 내 클럽 일부를 읽지 못해 가입 여부를 확정할 수 없다 — 가입 버튼을 잠근다. */
  joinUnconfirmed?: boolean;
  /** 「승인 대기」를 누르면 내 가입 신청 기록의 그 행(신청 취소)으로 데려간다. */
  onShowPendingRequest?: () => void;
  /** 추천/공개 그룹 카드용 매칭 이유 */
  why?: string;
  /** 다음 이벤트 라벨 (예: "4/20(토) 07:00 · 북한강") */
  nextEvent?: string;
  /** 이번 주 활동(km) */
  weekDistKm?: number;
  /** 새 게시물 카운트 */
  newPosts?: number;
}

const KIND_LABEL_KEYS: Record<GroupKind, string> = {
  club: "card.kind.club",
  running_crew: "card.kind.runningCrew",
  tri_team: "card.kind.triTeam",
  corporate: "card.kind.corporate",
};

const DISCIPLINE_META: Record<string, { labelKey: string; color: string; icon: ReactNode }> = {
  bike: { labelKey: "card.discipline.bike", color: "var(--lime)", icon: <SportIcon sport="bike" size={ICON_SIZE.md} /> },
  run: { labelKey: "card.discipline.run", color: "var(--amber)", icon: <SportIcon sport="run" size={ICON_SIZE.md} /> },
  swim: { labelKey: "card.discipline.swim", color: "var(--aqua)", icon: <SportIcon sport="swim" size={ICON_SIZE.md} /> },
  tri: { labelKey: "card.discipline.tri", color: "var(--aqua)", icon: <Triangle size={ICON_SIZE.xs} /> },
};

function badgeText(name: string): string {
  // 영문 이름은 단어 머리글자를, 그 외 이름은 처음 두 글자를 사용한다.
  const trimmed = name.trim();
  if (!trimmed) return "??";
  const ascii = /^[A-Za-z\s]+$/.test(trimmed);
  if (ascii) {
    const words = trimmed.split(/\s+/).filter(Boolean);
    return words.slice(0, 3).map((w) => w[0]?.toUpperCase() ?? "").join("") || trimmed.slice(0, 3).toUpperCase();
  }
  return Array.from(trimmed).slice(0, 2).join("");
}

/** 클럽 아이콘 글자 — 운영자가 정한 배지, 없으면 이름에서 만든다(최대 3자). */
export function clubBadgeLabel(group: { name: string; badge?: unknown }): string {
  const badge = typeof group.badge === "string" ? group.badge.trim() : "";
  return Array.from(badge || badgeText(group.name)).slice(0, 3).join("").toUpperCase();
}

export default function GroupCard({ group, showJoinButton, showMyRole, onJoin, joining, joinPending, joinChecking, joinUnconfirmed, onShowPendingRequest, why, nextEvent, weekDistKm, newPosts }: GroupCardProps) {
  const { user } = useAuth();
  const { role: ownRole } = useGroupMemberRole(showMyRole ? group.id : undefined, showMyRole ? user?.uid : undefined, showMyRole ? group.creatorId : undefined);
  const { t } = useTranslation("group");
  const primarySport = (group.sports && group.sports[0]) ?? group.discipline ?? "bike";
  const meta = DISCIPLINE_META[primarySport] ?? DISCIPLINE_META.bike!;
  const kindLabel = group.kind ? t(KIND_LABEL_KEYS[group.kind]) : null;
  const badgeLabel = clubBadgeLabel(group);

  const content = (
    <Card padding="none"
      style={{
        padding: 'var(--space-4)',
        display: "grid",
        gridTemplateColumns: "calc(var(--space-8) + var(--space-2)) minmax(0, 1fr)",
        gap: "var(--space-3)",
        transition: "border-color 0.15s",
      }}
    >
      {/* 클럽 아이콘 56, 모서리 12 (K5) */}
      <div
        aria-hidden="true"
        style={{
          width: "calc(var(--space-8) + var(--space-2))", height: "calc(var(--space-8) + var(--space-2))", borderRadius: "var(--r-lg)",
          background: "var(--bg-2)",
          display: "grid", placeItems: "center",
          fontSize: "var(--ft-body-medium-size)", fontWeight: 800, color: meta.color, letterSpacing: "-0.02em",
          flexShrink: 0, whiteSpace: "nowrap", overflow: "hidden", lineHeight: 1,
        }}
      >
        {badgeLabel}
      </div>

      {/* Body */}
      <div className="min-w-0">
        <div className="club-card-name-row flex items-center" style={{ gap: "var(--space-1-5)", marginBottom: 'var(--space-1)' }}>
          {showJoinButton ? <Link data-testid="C0-2-2" to={`/club/${group.id}`}>
          <Text as="h3" variant="subtitle" truncate tone="primary" style={{ margin: 0 }}>
            {group.name}
          </Text>
          </Link> : <>
          <Text as="h3" variant="subtitle" truncate tone="primary" style={{ margin: 0 }}>
            {group.name}
          </Text>
          </>}
          {showMyRole && ownRole && <Chip style={{ whiteSpace: "nowrap", flexShrink: 0 }}>{t(ownRole === "member" ? "members.role.member" : ownRole === "co-leader" ? "members.role.coLeader" : "members.role.leader")}</Chip>}
          {!showMyRole && group.isLeader && (
            <Chip style={{ color: "var(--lime)", fontSize: "var(--ft-caption-size)", padding: "1px 6px", whiteSpace: "nowrap" }}>{t("card.leader")}</Chip>
          )}
        </div>
        <div className="flex items-center flex-wrap text-[length:var(--ft-body-small-size)]" style={{ gap: 'var(--space-1)', color: "var(--ink-2)", marginBottom: "var(--space-1-5)" }}>
          <span aria-hidden="true" style={{ display: "inline-flex", alignItems: "center", color: meta.color }}>{meta.icon}</span>
          {/* 종목 15 청록 (K5) */}
          <span style={{ color: "var(--control-accent-text)" }}>{kindLabel ?? t(meta.labelKey)}</span>
          {group.city && (<><span aria-hidden="true">·</span><span>{group.city}</span></>)}
          {typeof group.memberCount === "number" && Number.isFinite(group.memberCount) && group.memberCount >= 0 && (<>
            <span aria-hidden="true">·</span>
            <span>{t("card.memberCount", { count: group.memberCount })}</span>
          </>)}
        </div>
        {group.description && !why && (
          <p className="text-[length:var(--ft-body-small-size)] line-clamp-2" style={{ color: "var(--ink-2)", margin: 0 }}>{group.description}</p>
        )}
        {why && (
          <p className="text-[length:var(--ft-body-size)]" style={{ color: "var(--ink-2)", margin: 0 }}>{why}</p>
        )}

        {/* 메타 표시 (이번 주 활동 / 다음 이벤트 / 새 게시물) */}
        {(weekDistKm != null || nextEvent || (newPosts ?? 0) > 0) && (
          <div className="flex items-center flex-wrap text-[length:var(--ft-body-size)]" style={{ gap: 'var(--space-2)', marginTop: 'var(--space-2)', color: "var(--ink-2)" }}>
            {weekDistKm != null && (
              <span><span style={{ color: "var(--ink-3)" }}>{t("card.thisWeek")}</span> <Text variant="num" style={{ color: "var(--ink-0)" }}>{weekDistKm.toFixed(0)}km</Text></span>
            )}
            {nextEvent && (
              <span><span style={{ color: "var(--ink-3)" }}>{t("card.next")}</span> <span style={{ color: "var(--ink-0)" }}>{nextEvent}</span></span>
            )}
            {(newPosts ?? 0) > 0 && (
              <Chip style={{ color: "var(--lime)", fontSize: "var(--ft-caption-size)" }}>{t("card.newPosts", { count: newPosts })}</Chip>
            )}
          </div>
        )}

        {showJoinButton && onJoin && (
          <div style={{ marginTop: "var(--space-2)" }}>
            {joinUnconfirmed && !joinPending && !joining && !joinChecking ? (
              // 「가입 확인 필요」를 누르면 클럽 화면으로 — 거기서 이 클럽 하나의 회원 여부를 읽는다.
              // 목록 다시 읽기는 같은 이유로 또 실패하므로 두지 않는다(#1574).
              <Link data-testid="C0-2-3" to={`/club/${group.id}`} className={buttonClass({ variant: "primary", size: "sm", touchHeight: true })}>
                {t("card.joinUnconfirmed")}
              </Link>
            ) : (
            <Button data-testid="C0-2-3"
              type="button"
              // 「승인 대기」를 누르면 다시 신청하지 않고 내 가입 신청 기록의 그 행으로 데려간다.
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (joinPending) onShowPendingRequest?.(); else onJoin(); }}
              disabled={joining || (joinPending && !onShowPendingRequest) || joinChecking || joinUnconfirmed} variant={joinPending ? "secondary" : "primary"} size="sm" touchHeight
            >
              {joinPending ? t("card.joinPending") : joining ? t("card.joining") : joinChecking ? t("card.joinChecking") : joinUnconfirmed ? t("card.joinUnconfirmed") : t("card.join")}
            </Button>
            )}
          </div>
        )}
      </div>
    </Card>
  );

  if (showJoinButton) return content;
  return <Link data-testid="C0-1-2" to={`/club/${group.id}`} style={{ textDecoration: "none" }}>{content}</Link>;
}
