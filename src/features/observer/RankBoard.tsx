import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button, IconButton } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { jerseyCss } from "../../vendor/world-observer";

export interface RankRow {
  uid: string;
  rank: number | null;
  name: string;
  /** 선두 격차 또는 "선두". 코스 비교가 없으면 빈 글자. */
  gap: string;
  /** 주행 중이 아닐 때만 있다. */
  status: string | null;
  /** 눈에 띄게 표시할 상태 */
  alert?: string;
}

interface Props {
  rows: RankRow[];
  watchedUid: string | null;
  title: string;
  /** 순위표 이름(접기·펼치기 단추) */
  label: string;
  onWatch: (uid: string) => void;
  narrow: boolean;
  /** 무대 높이(px). 온전한 행 수를 정한다. */
  height: number;
}

export default function RankBoard({rows, watchedUid, title, label, onWatch, narrow, height}: Props) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const [coarse] = useState(() => window.matchMedia?.("(pointer: coarse)").matches ?? false);
  const list = useRef<HTMLOListElement>(null);
  const open = choice ?? !narrow;
  const rowPx = coarse ? 44 : 30;
  // 낮은 무대에서도 행이 잘리지 않게 온전한 행 수만 연다.
  const visible = Math.max(3, Math.min(rows.length, Math.floor((height || 600) * (narrow ? 0.45 : 0.55) / rowPx)));
  const at = Math.max(0, rows.findIndex(r => r.uid === watchedUid));
  // 보고 있는 사람이 늘 보이게 가운데로 옮긴다.
  useEffect(() => {
    if (open && list.current) list.current.scrollTop = Math.max(0, at - Math.floor(visible / 2)) * rowPx;
  }, [open, at, visible, rowPx]);
  // 휴대폰은 접으면 보고 있는 사람과 바로 앞뒤만 가로로 보인다.
  const strip = narrow && !open ? rows.slice(Math.max(0, Math.min(at - 1, rows.length - 3)), Math.max(0, Math.min(at - 1, rows.length - 3)) + 3) : null;

  const row = (r: RankRow) => <li key={r.uid} data-alert={r.alert}>
    <Button size="sm" variant="ghost" onMedia row="item" dense={!narrow} touchHeight={coarse} aria-pressed={watchedUid === r.uid} onClick={() => onWatch(r.uid)}>
      <span className="observer-rank-row">
        <b>{r.rank ?? "—"}</b>
        <i style={{background: jerseyCss(r.uid)}} aria-hidden="true" />
        <span className="observer-name">{r.name}</span>
        {!strip && <span className="observer-gap">{r.status ? <small>{r.status}</small> : r.gap}</span>}
      </span>
    </Button>
  </li>;

  return <div className={`observer-ranks${strip ? " is-strip" : ""}`} data-observer-id="OB-1-2" data-observer-panel>
    {strip ? <div className="observer-rank-head">
      <ol>{strip.map(row)}</ol>
      <IconButton size="sm" onMedia aria-label={label} title={label} aria-expanded={false}
        icon={<ChevronDown size={ICON_SIZE.sm} />} onClick={() => setChoice(true)} />
    </div> : <>
      <Button size="sm" variant="ghost" row="head" aria-expanded={open} aria-label={label} title={label}
        trailingIcon={open ? <ChevronUp size={ICON_SIZE.sm} /> : <ChevronDown size={ICON_SIZE.sm} />} onClick={() => setChoice(!open)}>
        <span className="observer-name">{title}</span>
      </Button>
      {open && <ol ref={list} style={{"--observer-row": `${rowPx}px`, "--observer-rows": visible} as CSSProperties}>{rows.map(row)}</ol>}
    </>}
  </div>;
}
