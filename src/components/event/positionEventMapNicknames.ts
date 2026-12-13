type LabelBox = {left: number; top: number; right: number; bottom: number};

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
    return [{label, anchor, width: label.offsetWidth, height: label.offsetHeight}];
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
    const right = place(anchor.right, centerY - height / 2);
    const candidates = [
      right,
      place(anchor.left - width, centerY - height / 2),
      place(centerX - width / 2, anchor.top - height),
      place(centerX - width / 2, anchor.bottom),
    ];
    const position = candidates.find(box => !occupied.some(other => overlaps(box, other))) ?? right;
    occupied.push(position);
    label.style.translate = `${position.left - anchor.left}px ${position.top - anchor.top}px`;
  }
}
