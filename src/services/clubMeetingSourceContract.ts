export interface ClubMeetingSourceRequest {
  groupId: string;
  url: string;
  selNum?: string;
}

export type ReservationStatus = "open" | "closed" | "unknown";

type Tour08Product = { kind: "tour08"; goodsNum: string; url: string };
type Tour08DepartureSource = Tour08Product & { selNum: string };
type LaraSource = { kind: "lara"; cafeId: string; articleId: string; url: string };

export interface ClubMeetingSourceDraft {
  result: "draft";
  source: Tour08DepartureSource | LaraSource;
  snapshot: {
    schemaVersion: 1;
    checkedAt: string;
    fields: {
      title?: string;
      dates?: string[];
      startsAt?: string;
      endsAt?: string;
      meetingPlace?: string;
      courseSummary?: string;
      scheduleStatus?: "cancellation_reported";
      reservationStatus: ReservationStatus;
    };
  };
  freshness: "fresh" | "stale";
  warnings: string[];
}

export interface Tour08Departure {
  selNum: string;
  date: string;
  reservationStatus: ReservationStatus;
}

export type ExistingClubMeetingSource = {
  result: "existing";
  eventId: string;
  status: "OPEN" | "LIVE" | "CANCELLED" | "FINISHED";
};

export type ClubMeetingSourceUnavailable = {
  result: "unavailable";
  reason: "ACCESS_DENIED" | "SOURCE_MISSING" | "FORMAT_CHANGED" | "UPSTREAM_FAILURE" | "RESPONSE_TOO_LARGE" | "SELECTION_UNVERIFIED";
  retryable: boolean;
  manualCompletion: boolean;
};

export type ClubMeetingSourceResult =
  | ClubMeetingSourceDraft
  | ExistingClubMeetingSource
  | ClubMeetingSourceUnavailable
  | { result: "selection_required"; source: Tour08Product; title: string; checkedAt: string; departures: Tour08Departure[] };

export type GetClubMeetingSourceDraft = (request: ClubMeetingSourceRequest) => Promise<ClubMeetingSourceResult>;
