import { naverMapUrl } from "../club-preparation/meetingPlaceMap";
import { Alert, buttonClass, Card, Chip, DataTable, Text } from "../../theme/components";
import type { NoticeContent, PublicNotice } from "./contract";
import { noticeDate, type NoticeText } from "./text";

function noticeRows(content: NoticeContent, text: NoticeText, lang: string) {
  return {
    title: content.title,
    decision: text[content.decision],
    registration: text[content.registration],
    startsAtMs: noticeDate(content.startsAtMs, lang),
    placeText: content.placeText,
    nextDecisionAtMs: content.nextDecisionAtMs === undefined ? undefined : noticeDate(content.nextDecisionAtMs, lang),
    returnAtMs: content.returnAtMs === undefined ? undefined : noticeDate(content.returnAtMs, lang),
    sourceUrl: content.sourceUrl,
  };
}

type Rows = ReturnType<typeof noticeRows>;

function NoticeDetails({ rows, text, omit = [] }: { rows: Rows; text: NoticeText; omit?: (keyof Rows)[] }) {
  return <dl className="space-y-2">
    {(Object.keys(rows) as (keyof Rows)[]).map(key => rows[key] !== undefined && !omit.includes(key) && (
      <div key={key} className="break-words">
        <Text as="dt" variant="label" tone="secondary">{text[key]}</Text>
        <Text as="dd" variant="bodyMedium" tone="primary">{rows[key]}</Text>
      </div>
    ))}
  </dl>;
}

export function NoticePreview({ before, after, text, lang }: {
  before?: NoticeContent; after: NoticeContent; text: NoticeText; lang: string;
}) {
  const next = noticeRows(after, text, lang);
  const previous = before && noticeRows(before, text, lang);
  if (!previous) return <Card title={text.preview}><NoticeDetails rows={next} text={text} /></Card>;
  const comparison = (Object.keys(next) as (keyof Rows)[]).flatMap(key => {
    const before = previous[key], after = next[key];
    if (before === undefined && after === undefined) return [];
    const change = before === after ? undefined : before === undefined ? text.added : after === undefined ? text.removed : text.changed;
    return [{ key, before, after, change }];
  });
  return <DataTable caption={text.preview} density="compact" stickyFirstColumn={false}
    rows={comparison} rowKey={row => row.key} emptyLabel={text.empty}
    columns={[
      { id: "field", header: text.field, rowHeader: true, cell: row => <>{text[row.key]} {row.change && <Chip>{row.change}</Chip>}</> },
      { id: "before", header: text.before, cell: row => row.before ?? "—" },
      { id: "after", header: text.after, cell: row => row.after ?? "—" },
    ]} />;
}

export function PublicNoticeFields({ notice, text, lang }: { notice: PublicNotice; text: NoticeText; lang: string }) {
  if (notice.decision === "cancelled") return <Card className="space-y-3">
    <Text as="h1" variant="pageTitle" tone="primary">{text.cancelled}</Text>
    <p>{text.cancelledAt} · {noticeDate(notice.cancelledAtMs, lang)}</p>
  </Card>;

  const map = notice.decision === "proceed" && naverMapUrl({ name: notice.placeText });
  return <Card className="space-y-4">
    <Text as="h1" variant="pageTitle" tone="primary" className="break-words">{notice.title}</Text>
    <div className="flex flex-wrap gap-2">
      <Chip variant={notice.decision === "proceed" ? "success" : "warning"}>{text[notice.decision]}</Chip>
      <Chip>{text[notice.registration]}</Chip>
    </div>
    <Text as="p" variant="bodySmall" tone="secondary">{text.updated} · {noticeDate(notice.updatedAtMs, lang)}</Text>
    {notice.decision !== "proceed" && <Alert variant="warning">{text.noConfirmedDeparture}</Alert>}
    <NoticeDetails rows={noticeRows(notice, text, lang)} text={text} omit={["title", "decision", "registration", "sourceUrl"]} />
    <NoticeActions>
      {map && <a className={buttonClass({ variant: "secondary", wrap: true })} href={map} rel="noreferrer">{text.map}</a>}
      {notice.registration === "open" && notice.sourceUrl && (
        <a className={buttonClass({ variant: "secondary", wrap: true })} href={notice.sourceUrl} rel="noreferrer">
          {text.openSource}
        </a>
      )}
    </NoticeActions>
  </Card>;
}

export function noticeCorrection(
  notice: PublicNotice, before: NoticeContent | undefined, kind: "cafe" | "sms",
  url: string, text: NoticeText, lang: string,
) {
  if (notice.decision === "cancelled") return [text.cancelled, `${text.cancelledAt} · ${noticeDate(notice.cancelledAtMs, lang)}`, url].join("\n");
  const rows = noticeRows(notice, text, lang);
  const previous = before && noticeRows(before, text, lang);
  const keys = ["startsAtMs", "placeText", "nextDecisionAtMs", "returnAtMs", "sourceUrl"] as const;
  const changed = keys.filter(key => previous && previous[key] !== rows[key]);
  const visible = kind === "cafe" ? keys : changed.length ? changed : keys.slice(0, 3);
  return [
    `[${rows.decision}] ${rows.title}`, rows.registration,
    ...visible.flatMap(key => {
      if (key === "sourceUrl" && notice.registration !== "open") return [];
      const value = rows[key];
      if (value === undefined && !changed.includes(key)) return [];
      return [`${changed.includes(key) ? `[${text.changed}] ` : ""}${text[key]} · ${value ?? text.removed}`];
    }),
    `${text.updated} · ${noticeDate(notice.updatedAtMs, lang)}`, url,
  ].join("\n");
}

export function NoticeActions({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}
