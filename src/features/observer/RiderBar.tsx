import { ChevronLeft, ChevronRight } from "lucide-react";
import { IconButton } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { jerseyCss } from "../../vendor/world-observer";
import type { ObserverText } from "./props";

interface Props {
  /** rank 가 undefined 면 순위를 비교하지 않는 화면, null 이면 서버 순위가 없다. */
  rider: {uid: string; name: string; rank: number | null | undefined; speedMps: number | null; gap: string | null; power: number | null; heartRate: number | null; status: string | null} | null;
  onStep: (direction: 1 | -1) => void;
  text: ObserverText;
}

/** 중계 하단 자막 띠(OB-2). */
export default function RiderBar({rider, onStep, text}: Props) {
  return <div className="observer-rider" data-observer-id="OB-1-3" data-observer-panel>
    <IconButton size="sm" onMedia data-observer-id="OB-1-4" aria-label={text.prev} title={text.prev} icon={<ChevronLeft size={ICON_SIZE.md} />} onClick={() => onStep(-1)} />
    {rider ? <div key={rider.uid} className="observer-rider-info">
      {rider.rank !== undefined && <b className="observer-rider-rank">{rider.rank ?? "—"}</b>}
      <i style={{background: jerseyCss(rider.uid)}} aria-hidden="true" />
      <div className="observer-rider-name">
        <strong>{rider.name}</strong>
        {rider.status && <small>{rider.status}</small>}
      </div>
      <dl>
        <div className="observer-speed"><dt>{text.speed}</dt>
          <dd>{rider.speedMps === null ? "—" : (rider.speedMps * 3.6).toFixed(1)}<small> km/h</small></dd></div>
        {rider.gap !== null && <div className="observer-rider-gap"><dt>{text.gap}</dt><dd>{rider.gap}</dd></div>}
        {rider.power !== null && <div className="observer-rider-power"><dt>{text.power}</dt><dd>{rider.power} W</dd></div>}
        {rider.heartRate !== null && <div className="observer-rider-heart"><dt>{text.heartRate}</dt><dd>{rider.heartRate} bpm</dd></div>}
      </dl>
    </div> : <div className="observer-rider-info"><small>{text.noSelection}</small></div>}
    <IconButton size="sm" onMedia data-observer-id="OB-1-4" aria-label={text.next} title={text.next} icon={<ChevronRight size={ICON_SIZE.md} />} onClick={() => onStep(1)} />
  </div>;
}
