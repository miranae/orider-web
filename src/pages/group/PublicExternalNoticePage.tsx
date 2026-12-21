import { useEffect } from "react";
import { useParams } from "react-router-dom";
import { Alert, Button } from "../../theme/components";
import { noticeIdSchema } from "../../features/external-meeting-notices/contract";
import { externalNoticesEnabled } from "../../features/external-meeting-notices/paths";
import { PublicNoticeFields } from "../../features/external-meeting-notices/NoticeFields";
import { useNoticeText } from "../../features/external-meeting-notices/text";
import { usePublicNotice } from "../../features/external-meeting-notices/usePublicNotice";

export default function PublicExternalNoticePage() {
  const { noticeId } = useParams();
  const { text } = useNoticeText();
  useEffect(() => {
    const element = document.createElement("meta");
    element.name = "robots";
    element.content = "noindex, nofollow";
    document.head.append(element);
    return () => element.remove();
  }, []);
  return <main className="mx-auto max-w-2xl space-y-4 p-4">
    {externalNoticesEnabled() && noticeId && noticeIdSchema.safeParse(noticeId).success
      ? <PublicNoticeContent key={noticeId} noticeId={noticeId} />
      : <Alert>{text.unavailable}</Alert>}
  </main>;
}

function PublicNoticeContent({ noticeId }: { noticeId: string }) {
  const { text, lang } = useNoticeText();
  const { state, retry } = usePublicNotice(noticeId);
  if (state.status === "available") return <>
    <PublicNoticeFields notice={state.notice} text={text} lang={lang} />
    <Button onClick={retry} variant="ghost">{text.retry}</Button>
  </>;
  if (state.status === "loading") return <p role="status">{text.loading}</p>;
  return <>
    <Alert variant={state.status === "unavailable" ? "info" : "warning"}>{text[state.status]}</Alert>
    {(state.status === "error" || state.status === "rate") && <Button onClick={retry}>{text.retry}</Button>}
  </>;
}
