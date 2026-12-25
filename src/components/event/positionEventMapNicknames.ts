type LabelBox = {left: number; top: number; right: number; bottom: number};
const LABEL_GAP = 4;

function overlaps(first: LabelBox, second: LabelBox) {
  return first.left < second.right && first.right > second.left &&
    first.top < second.bottom && first.bottom > second.top;
}

const DOT_PX = 16;

/** 겹친 점을 차선 순서대로 옆으로 편다. 점만 옮기고 좌표는 그대로다. */
function spreadDots(container: HTMLElement) {
  const pins = Array.from(container.querySelectorAll<HTMLElement>("[data-lane]")).map(pin => {
    const box = pin.getBoundingClientRect();
    return {pin, x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2, lane: Number(pin.dataset.lane)};
  });
  const groups: (typeof pins)[] = [];
  for (const pin of pins) {
    const group = groups.find(g => Math.hypot(g[0]!.x - pin.x, g[0]!.y - pin.y) < DOT_PX);
    if (group) group.push(pin); else groups.push([pin]);
  }
  const shifts = new Map<HTMLElement, number>();
  for (const group of groups) {
    const centre = group.reduce((sum, item) => sum + item.x, 0) / group.length;
    group.sort((a, b) => a.lane - b.lane).forEach((item, index) => {
      // 무리 가운데 둘레에 고르게 놓는다.
      const dx = group.length > 1 ? centre + (index - (group.length - 1) / 2) * DOT_PX - item.x : 0;
      const dot = item.pin.querySelector<HTMLElement>(":scope > i");
      if (dot) dot.style.translate = dx ? `${dx}px 0` : "";
      shifts.set(item.pin, dx);
    });
  }
  return shifts;
}

/** Keep nearby nicknames next to their dots and inside the visible map where possible. */
export function positionEventMapNicknames(container: HTMLElement, broadcast = false) {
  const bounds = container.getBoundingClientRect();
  const shifts = broadcast ? spreadDots(container) : null;
  const labels = Array.from(container.querySelectorAll<HTMLElement>(".event-map-nickname")).flatMap(label => {
    const anchor = label.parentElement?.getBoundingClientRect();
    if (!anchor || !overlaps(anchor, bounds)) return [];
    const {width, height} = label.getBoundingClientRect();
    const dx = shifts?.get(label.parentElement!) ?? 0;
    return [{label, anchor, width, height, dx}];
  });
  // 중계 화면: 오버레이 아래는 피하고, 고른 사람 이름표를 먼저 놓는다.
  const panels = broadcast ? Array.from(container.closest("[data-observer-stage]")?.querySelectorAll("[data-observer-panel]") ?? [])
    .map(panel => panel.getBoundingClientRect()).filter(box => box.width > 0 && box.height > 0) : [];
  if (broadcast) labels.sort((a, b) => Number(b.label.dataset.selected === "true") - Number(a.label.dataset.selected === "true"));
  const moved = (anchor: LabelBox, dx: number) => ({left: anchor.left + dx, right: anchor.right + dx, top: anchor.top, bottom: anchor.bottom});
  const occupied: LabelBox[] = [...panels, ...labels.map(({anchor, dx}) => moved(anchor, dx))];
  for (const {label, anchor: origin, width, height, dx} of labels) {
    const anchor = moved(origin, dx);
    const centerX = (anchor.left + anchor.right) / 2;
    const centerY = (anchor.top + anchor.bottom) / 2;
    const place = (x: number, y: number) => {
      const left = Math.max(bounds.left, Math.min(x, bounds.right - width));
      const top = Math.max(bounds.top, Math.min(y, bounds.bottom - height));
      return {left, top, right: left + width, bottom: top + height};
    };
    const right = place(anchor.right + LABEL_GAP, centerY - height / 2);
    const above = place(centerX - width / 2, anchor.top - height - LABEL_GAP);
    const left = place(anchor.left - width - LABEL_GAP, centerY - height / 2);
    const below = place(centerX - width / 2, anchor.bottom + LABEL_GAP);
    const candidates = broadcast ? [above, right, left, below] : [right, left, above, below];
    const isFree = (box: LabelBox) => !occupied.some(other => overlaps(box, other));
    let position = candidates.find(isFree);
    if (!position) {
      // At map edges several directions can clamp to the same spot. Stack
      // alongside the dot at the nearest available edge of an occupied box.
      position = occupied.flatMap(box => [
        place(right.left, box.top - height - LABEL_GAP),
        place(right.left, box.bottom + LABEL_GAP),
      ]).sort((a, b) => Math.abs(a.top - right.top) - Math.abs(b.top - right.top)).find(isFree);
    }
    // 중계 화면은 겹칠 바에야 감춘다(고른 사람은 남긴다).
    if (broadcast) label.style.visibility = position || label.dataset.selected === "true" ? "" : "hidden";
    position ??= broadcast ? above : right;
    if (broadcast) label.dataset.place = position === above ? "above" : "side";
    occupied.push(position);
    label.style.translate = `${position.left - origin.left}px ${position.top - origin.top}px`;
  }
}
