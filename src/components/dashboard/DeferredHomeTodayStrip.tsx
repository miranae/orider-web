import { useMemo, useState, Suspense, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { ErrorBoundary } from "../ErrorBoundary";
import { Button, Card, Text } from "../../theme/components";
import { lazyWithRetry } from "../../utils/lazyWithRetry";
import type HomeTodayStrip from "./HomeTodayStrip";

/** Desktop-only module loading must not suspend or replace the activity feed. */
export default function DeferredHomeTodayStrip(props: ComponentProps<typeof HomeTodayStrip>) {
  const { t } = useTranslation("dashboard");
  const [attempt, setAttempt] = useState(0);
  const Strip = useMemo(() => lazyWithRetry(() => import("./HomeTodayStrip")), [attempt]);
  // 왼쪽 칸 아래(insights)는 상태 카드를 다시 띄우지 않는다 — 불러오는 중·실패 안내는 오른쪽 칸 하나로 충분하다.
  if (props.part === "insights") return <ErrorBoundary key={attempt} fallback={() => null}><Suspense fallback={null}><Strip {...props} /></Suspense></ErrorBoundary>;
  // afterToday(내 클럽 등)는 이 모듈과 무관한 카드라 불러오는 중·실패해도 그대로 보인다.
  return <ErrorBoundary key={attempt} fallback={() => <><Card>
    <Text role="alert">{t("todayStrip.unavailable")}</Text>
    <Button size="sm" variant="outline" onClick={() => setAttempt(value => value + 1)}>{t("feed.error.retry")}</Button>
  </Card>{props.afterToday}</>}>
    <Suspense fallback={<><Card role="status"><Text tone="secondary">{t("todayStrip.loading")}</Text></Card>{props.afterToday}</>}>
      <Strip {...props} />
    </Suspense>
  </ErrorBoundary>;
}
