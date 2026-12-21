import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { getClubMeetingSourceDraft } from "../../services/clubMeetingSource";
import { Alert, Stack } from "../../theme";
import type { State } from "./domain";
import { recoverSourceSubmission, ResolvedMeetingSource, sourceDraftNamespace } from "./MeetingSourceAuthoring";
import { finishSourceSubmission } from "./meetingDrafts";
import { meetingFromSource } from "./meetingSourceCandidates";
import { Tour08SourcePicker } from "./Tour08SourcePicker";
import { parseTour08Source, type Tour08Review } from "./tour08Source";
import { readTour08Recovery } from "./tour08Recovery";

export default function Tour08MeetingAuthoring({ uid, groupId, state, english, onClose, onOpen }: {
  uid: string;
  groupId: string;
  state: State;
  english: boolean;
  onClose: () => void;
  onOpen: (eventId: string) => void;
}) {
  const services = useFirebaseServices();
  const { t } = useTranslation("clubMeeting", { keyPrefix: "tour08" });
  const [review, setReview] = useState<Tour08Review>();
  const [pendingSource, setPendingSource] = useState(() => {
    const { recovery } = readTour08Recovery(uid, groupId);
    const product = parseTour08Source(recovery.url);
    const selNum = product?.selNum ?? recovery.selected;
    if (!product || !selNum) return;
    const sourceKey = `tour08:${product.goodsNum}:${selNum}`;
    if (recoverSourceSubmission(uid, groupId, product.url, sourceKey, selNum)) {
      return { url: product.url, selNum, sourceKey };
    }
  });
  const [saveRejected, setSaveRejected] = useState(false);
  const [lookupVersion, setLookupVersion] = useState(0);
  const open = (eventId: string) => {
    const viewer = services.auth.currentUser;
    if (viewer?.uid === uid && services.isSessionApproved?.(viewer) !== false) onOpen(eventId);
  };

  const { draft, schedule } = review ?? {};
  const source = draft?.source;
  const place = schedule?.rideStartPlace.trim() ?? "";
  const time = schedule?.rideStart.slice(11) ?? "";
  const date = schedule?.rideStart.slice(0, 10);
  const note = schedule && [[
    schedule.trainDeparture && t("trainDeparture") + " · " + schedule.trainDeparture.replace("T", " "),
    schedule.trainArrival && t("trainArrival") + " · " + schedule.trainArrival.replace("T", " "),
    t("rideReturn") + " · " + schedule.rideReturn.replace("T", " ") + " KST",
    t("regroupPlace") + " · " + schedule.regroupPlace.trim(),
    schedule.returnTrain && t("returnTrain") + " · " + schedule.returnTrain.replace("T", " "),
    schedule.courseCandidate && t("courseCandidate") + " · " + schedule.courseCandidate.trim(),
  ].filter(Boolean).join("\n"), schedule.timetable.trim()].filter(Boolean).join("\n\n");

  const refresh = () => {
    setPendingSource(undefined);
    setReview(undefined);
    setLookupVersion(value => value + 1);
  };
  const onRejected = () => {
    setSaveRejected(true);
    refresh();
  };
  if (pendingSource) return <ResolvedMeetingSource {...pendingSource} uid={uid} groupId={groupId}
    state={state} english={english} onClose={onClose} onComplete={open} refresh={refresh} onRejected={onRejected} />;
  return <Stack>
    <div hidden={!!review}>
      {saveRejected && <Alert variant="warning">{t("saveRejected")}</Alert>}
      <Tour08SourcePicker key={lookupVersion} userId={uid} groupId={groupId}
        getSourceDraft={request => getClubMeetingSourceDraft(request, services)}
        onReview={next => { setSaveRejected(false); setReview(next); }} onCancel={onClose}
        onExisting={(meeting, selection) => {
          const key = `tour08:${selection.goodsNum}:${selection.selNum}`;
          const namespace = sourceDraftNamespace(uid, groupId, key);
          try {
            const pending = recoverSourceSubmission(uid, groupId, selection.url, key, selection.selNum);
            if (pending) finishSourceSubmission(namespace, pending, true);
          } catch { /* Existing meetings can be opened with storage disabled. */ }
          open(meeting.eventId);
        }} />
    </div>
    {draft && source && schedule && <ResolvedMeetingSource
      key={`tour08:${source.goodsNum}:${source.selNum}`}
      uid={uid} groupId={groupId} state={state} english={english}
      response={draft} selectedDate={draft.snapshot.fields.dates?.[0]} url={source.url}
      sourceKey={`tour08:${source.goodsNum}:${source.selNum}`} selNum={source.selNum}
      initial={{ ...meetingFromSource(draft, "tour"), date: date ?? "", time, place, capacity: null,
        joins: [{ id: "main", place, time }] }}
      returnAt={schedule.returnsAt} scheduleNote={note}
      onClose={() => setReview(undefined)}
      refresh={refresh} onRejected={onRejected}
      onComplete={open} />}
  </Stack>;
}
