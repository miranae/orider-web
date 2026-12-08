import { useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { LocalizedLink as Link } from "../components/LocalizedLink";
import { useLocalizedNavigate as useNavigate } from "../hooks/useLocalizedNavigate";
import { Copy, Search, ChevronRight, UserPlus } from "lucide-react";
import { useFriends } from "../hooks/useFriends";
import { useMyGroups } from "../hooks/useGroup";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import Avatar from "../components/Avatar";
import { ErrorState } from "../components/redesign";
import { Button, Text } from "../theme/components";
import { useMobile } from "../hooks/useMobile";
import { ICON_SIZE } from "../theme/tokens/icon";

export default function SocialPage() {
  const { t } = useTranslation("common");
  const [tab, setTab] = useState<"friends" | "groups">("friends");
  const { user } = useAuth();
  const navigate = useNavigate();

  if (!user) {
    return (
      <div style={{ padding: "var(--space-8) var(--space-6)", textAlign: "center", color: "var(--ink-4)", fontSize: "var(--fs-sm)" }}>
        {t("auth.loginRequiredTitle")}
      </div>
    );
  }

  return (
    /* 단일 열 관계 목록은 행 스캔 거리를 유지하도록 전역 1440px 셸 안에서 1120px로 제한한다. */
    <div className="mx-auto w-full max-w-[1120px]">
      {/* Page header — 모바일은 하단 탭 바가 "소셜" 라벨 제공하므로 중복 제목 숨김 */}
      <div
        className="hidden md:flex items-center sticky top-0 z-10"
        style={{
          height: 52, background: "var(--bg-1)", borderBottom: "1px solid var(--line-soft)",
          padding: "0 16px",
        }}
      >
        <span style={{ fontSize: "var(--fs-md)", fontWeight: 700, color: "var(--ink-0)", letterSpacing: "-0.02em" }}>
          {t("nav.social")}
        </span>
      </div>

      {/* Tabs */}
      <div
        className="flex sticky z-[9] top-0 md:top-[52px]"
        role="tablist"
        style={{ borderBottom: "1px solid var(--line-soft)", background: "var(--bg-1)" }}
      >
        {(["friends", "groups"] as const).map((k) => {
          const label = k === "friends" ? t("social.tabFriends") : t("social.tabGroups");
          const active = tab === k;
          return (
            <button
              key={k}
              onClick={() => setTab(k)}
              role="tab"
              aria-selected={active}
              className="flex-1 flex items-center justify-center relative"
              style={{
                padding: "12px 0", fontSize: "var(--fs-sm)", fontWeight: 500, minHeight: 44,
                color: active ? "var(--ink-0)" : "var(--ink-3)",
                background: "none", border: "none", cursor: "pointer",
              }}
            >
              {label}
              {active && (
                <div
                  style={{
                    position: "absolute", bottom: 0, left: 16, right: 16,
                    height: 2, background: "var(--lime)", borderRadius: "2px 2px 0 0",
                  }}
                />
              )}
            </button>
          );
        })}
      </div>

      {tab === "friends" && <FriendsTab />}
      {tab === "groups" && <GroupsTab onNavigate={(id) => navigate(`/club/${id}`)} />}
    </div>
  );
}

function FriendsTab() {
  const { t } = useTranslation("common");
  const { t: friendsT } = useTranslation("friends");
  const { friends, friendCode, pages } = useFriends("friends");
  const { loading, hasMore, error, retry, more } = pages.friends;
  const { showToast } = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const isMobile = useMobile();
  // 전폭 행: Layout px-4(16px) 인셋 음수마진으로 상쇄
  const fullBleedRow: CSSProperties = isMobile
    ? { padding: "var(--space-3) var(--space-4)", borderBottom: "1px solid var(--line-soft)", margin: "0 -16px" }
    : { padding: "var(--space-3) var(--space-4)", borderBottom: "1px solid var(--line-soft)" };

  const filtered = searchQuery
    ? friends.filter((f) => f.nickname?.toLowerCase().includes(searchQuery.toLowerCase()))
    : friends;

  return (
    <>
      {/* Search + invite */}
      <div className="flex flex-wrap gap-2" style={{ padding: "var(--space-3) var(--space-4) var(--space-2)" }}>
        <div
          className="flex-1 flex items-center gap-1.5"
          style={{
            background: "var(--bg-2)", border: "1px solid var(--line-soft)",
            borderRadius: "var(--r-md)", padding: "var(--space-2) var(--space-3)",
            minWidth: 180,
          }}
        >
          <Search size={ICON_SIZE.sm} style={{ color: "var(--ink-4)", flexShrink: 0 }} />
          <input
            type="text"
            aria-describedby="social-friend-search-scope"
            placeholder={t("social.searchFriendsPlaceholder")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              background: "none", border: "none", outline: "none", flex: 1,
              fontSize: "var(--fs-sm)", color: "var(--ink-1)", fontFamily: "inherit",
            }}
          />
        </div>
        <Link
          to="/athlete/me/friends"
          style={{
            padding: "8px 14px", background: "var(--bg-2)", border: "1px solid var(--line-soft)",
            borderRadius: "var(--r-md)", fontSize: "var(--fs-xs)", fontWeight: 600,
            color: "var(--ink-1)", cursor: "pointer", whiteSpace: "nowrap",
            display: "flex", alignItems: "center", gap: "var(--space-1)", textDecoration: "none",
          }}
        >
          <UserPlus size={ICON_SIZE.sm} />
          {t("social.addFriends")}
        </Link>
        <button
          onClick={() => {
            if (friendCode) {
              navigator.clipboard.writeText(friendCode);
              showToast(t("social.friendCodeCopied"));
            }
          }}
          style={{
            padding: "8px 14px", background: "var(--lime)", border: "none",
            borderRadius: "var(--r-md)", fontSize: "var(--fs-xs)", fontWeight: 600,
            color: "var(--primary-fg)", cursor: "pointer", whiteSpace: "nowrap",
            display: "flex", alignItems: "center", gap: 'var(--space-1)',
          }}
        >
          <Copy size={ICON_SIZE.sm} />
          {t("social.shareMyCode")}
        </button>
      </div>

      <div className="flex items-center justify-between" style={{ padding: "14px 16px 8px" }}>
        <Text id="social-friend-search-scope" variant="caption" tone="secondary">{friendsT("searchLoaded")}</Text>
      </div>

      {loading && (
        <div style={{ padding: "var(--space-6) var(--space-4)", textAlign: "center", color: "var(--ink-4)", fontSize: "var(--fs-sm)" }}>
          {t("button.loading")}
        </div>
      )}

      {filtered.map((f) => (
        <Link
          key={f.userId}
          to={`/athlete/${f.userId}`}
          className="flex items-center gap-3"
          style={{ ...fullBleedRow, textDecoration: "none" }}
        >
          <Avatar userId={f.userId} name={f.nickname || t("label.rider")} imageUrl={f.profileImage} size="md" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: "var(--fs-sm)", fontWeight: 600, color: "var(--ink-0)" }}>{f.nickname || t("label.rider")}</div>
            <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-4)", marginTop: 1 }}>{t("social.following")}</div>
          </div>
          <ChevronRight size={ICON_SIZE.md} style={{ color: "var(--ink-4)" }} />
        </Link>
      ))}

      {error != null && <Button variant="secondary" onClick={retry}>{friendsT("readFailed")}</Button>}
      {hasMore && error == null && <Button variant="secondary" block loading={loading} onClick={more}>{friendsT("loadMore")}</Button>}
      {!loading && error == null && filtered.length === 0 && (
        <div style={{ padding: "var(--space-8) var(--space-6)", textAlign: "center", color: "var(--ink-4)", fontSize: "var(--fs-sm)", lineHeight: 1.5 }}>
          <div>{searchQuery ? t("social.searchEmpty") : t("social.noFriends")}</div>
          {!searchQuery && (
            <>
              <div style={{ marginTop: "var(--space-1)", color: "var(--ink-3)" }}>{t("social.noFriendsDesc")}</div>
              <Link
                to="/athlete/me/friends"
                style={{
                  display: "inline-flex", alignItems: "center", gap: "var(--space-1)",
                  marginTop: "var(--space-4)", padding: "9px 14px",
                  background: "var(--lime)", color: "var(--primary-fg)",
                  borderRadius: "var(--r-md)", fontSize: "var(--fs-xs)",
                  fontWeight: 700, textDecoration: "none",
                }}
              >
                <UserPlus size={ICON_SIZE.sm} />
                {t("social.addFriends")}
              </Link>
            </>
          )}
        </div>
      )}
    </>
  );
}

function GroupsTab({ onNavigate }: { onNavigate: (id: string) => void }) {
  const { t } = useTranslation("common");
  const { user } = useAuth();
  const { groups, loading, error, retry } = useMyGroups(user?.uid);
  const isMobile = useMobile();
  // 전폭 행: Layout px-4(16px) 인셋 음수마진으로 상쇄
  const fullBleedRow: CSSProperties = isMobile
    ? { padding: "14px 16px", borderBottom: "1px solid var(--line-soft)", margin: "0 -16px" }
    : { padding: "14px 16px", borderBottom: "1px solid var(--line-soft)" };

  return (
    <>
      <div style={{ padding: "var(--space-3) var(--space-4) var(--space-2)" }}>
        <Link
          to="/clubs"
          style={{
            display: "block", width: "100%", padding: 11, textAlign: "center",
            background: "var(--bg-2)", border: "1px dashed var(--line)",
            borderRadius: "var(--r-lg)", fontSize: "var(--fs-sm)", color: "var(--ink-3)",
            textDecoration: "none", fontWeight: 500,
          }}
        >
          {t("social.newGroup")}
        </Link>
      </div>

      <div className="flex items-center justify-between" style={{ padding: "14px 16px 8px" }}>
        <Text variant="eyebrow">{t("social.myGroupCount", { count: groups.length })}</Text>
      </div>

      {loading && (
        <div style={{ padding: "var(--space-6) var(--space-4)", textAlign: "center", color: "var(--ink-4)", fontSize: "var(--fs-sm)" }}>
          {t("button.loading")}
        </div>
      )}

      {error && (
        <div style={{ padding: "var(--space-4)" }}>
          <ErrorState onRetry={retry} compact />
        </div>
      )}

      {!error && groups.map((g) => (
        <div
          key={g.id}
          onClick={() => onNavigate(g.id)}
          className="flex items-center gap-3 cursor-pointer"
          style={fullBleedRow}
        >
          <div
            className="flex items-center justify-center"
            style={{
              width: 42, height: 42, borderRadius: "var(--r-xl)", flexShrink: 0,
              background: "color-mix(in oklch, var(--lime) 14%, var(--bg-2))",
              border: "1px solid color-mix(in oklch, var(--lime) 30%, transparent)",
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--lime)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" /><circle cx="9" cy="7" r="4" />
              <path d="M23 21v-2a4 4 0 00-3-3.87" /><path d="M16 3.13a4 4 0 010 7.75" />
            </svg>
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: "var(--fs-sm)", fontWeight: 600, color: "var(--ink-0)" }}>{g.name}</div>
            <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-4)", marginTop: 1 }}>
              {t("social.memberCount", { count: g.memberCount || 0 })}
            </div>
          </div>
          <ChevronRight size={ICON_SIZE.md} style={{ color: "var(--ink-4)" }} />
        </div>
      ))}

      {!loading && !error && groups.length === 0 && (
        <div style={{ padding: "var(--space-8) var(--space-6)", textAlign: "center", color: "var(--ink-4)", fontSize: "var(--fs-sm)" }}>
          {t("social.noGroups")}
        </div>
      )}
    </>
  );
}
