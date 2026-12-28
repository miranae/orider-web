import { useEmbeddedTablet } from "../embedded/useEmbeddedTablet";
import "./ExploreReview.css";
import { useEmbeddedContent } from "../embedded/surfaceLoading";
import { useTranslation } from "react-i18next";
import { useAuth } from "../contexts/AuthContext";
import { useMyGroups } from "../hooks/useGroup";
import ChallengeFeed from "../components/discover/ChallengeFeed";
import GroupChallengesPanel from "../components/group/GroupChallengesPanel";
import CoachSignInButton from "./coach/CoachSignInButton";
import { ErrorState, LoadingSkeleton } from "../components/redesign";
import { Card, Text } from "../theme/components";

export default function ChallengesPage() {
  const { t } = useTranslation("common");
  const { user } = useAuth();
  const tablet = useEmbeddedTablet();
  const { groups, loading, error, retry } = useMyGroups(user?.uid);
  useEmbeddedContent("challenges", { loading: Boolean(user) && loading, error });
  return <div className="explore-challenges-surface space-y-4">
    <Text data-testid="E4-0" as="h1" variant="pageTitle" className="explore-page-title">{t("nav.challenges")}</Text>
    {!user ? <div data-testid="E4-1-3" className="space-y-4">
      <Text as="h2" variant="title">{t("challengeGuest.title")}</Text>
      <Text as="p" variant="body">{t("challengeGuest.body")}</Text>
      <Card className="space-y-1">
        <Text as="h3" variant="label">{t("challengeGuest.previewTitle")}</Text>
        <Text as="p" variant="bodySmall" tone="secondary">{t("challengeGuest.example")}</Text>
      </Card>
      <CoachSignInButton primary label={t("challengeGuest.loginAction")} />
    </div> : <>
      {!tablet && <ChallengeFeed part="monthly" />}
      {loading ? <LoadingSkeleton kind="list" count={2} /> : error ? <ErrorState title={t("error.generic")} onRetry={retry} /> : <GroupChallengesPanel userId={user.uid} groups={groups} />}
      {tablet && <ChallengeFeed part="monthly" />}
    </>}
  </div>;
}
