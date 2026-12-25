type LabelBox = {left: number; top: number; right: number; bottom: number};
const LABEL_GAP = 4;

function overlaps(first: LabelBox, second: LabelBox) {
  return first.left < second.right && first.right > second.left &&
    first.top < second.bottom && first.bottom > second.top;
}

/** Keep nearby nicknames next to their dots and inside the visible map where possible. */
export function positionEventMapNicknames(container: HTMLElement) {
  const bounds = container.getBoundingClientRect();
  const labels = Array.from(container.querySelectorAll<HTMLElement>(".event-map-nickname")).flatMap(label => {
    const anchor = label.parentElement?.getBoundingClientRect();
    if (!anchor || !overlaps(anchor, bounds)) return [];
    const {width, height} = label.getBoundingClientRect();
    return [{label, anchor, width, height}];
  });
  const occupied: LabelBox[] = labels.map(({anchor}) => anchor);
  for (const {label, anchor, width, height} of labels) {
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
    const candidates = [right, left, above, below];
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
    position ??= right;
    occupied.push(position);
    label.style.translate = `${position.left - anchor.left}px ${position.top - anchor.top}px`;
  }
}
