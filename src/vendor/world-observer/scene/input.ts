/** 캔버스의 끌기·확대·톡 치기. 키보드는 HUD 몫이라 듣지 않는다. */
const DRAG_PX = 5;
const TAP_MS = 500;

/** 휠은 드론 시점에서 Ctrl·⌘ 와 함께이거나 장면이 화면을 다 쓸 때만 확대에 쓴다. 그 밖에는 페이지가 스크롤한다. */
export const wheelZooms = (mode: string, event: { ctrlKey: boolean; metaKey: boolean }, captured: boolean) =>
  mode === "drone" && (captured || event.ctrlKey || event.metaKey);

export function bindInput(canvas: HTMLCanvasElement, handlers: {
  drag: (dx: number, dy: number) => void;
  zoom: (factor: number) => void;
  tap: (x: number, y: number) => void;
  user: () => void;
  /** 장면이 화면을 다 써 페이지 스크롤이 없다. */
  captured: () => boolean;
  wheel: (event: WheelEvent) => boolean;
}) {
  const pointers = new Map<number, { x: number; y: number }>();
  let start = { x: 0, y: 0, time: 0 };
  let moved = false;
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a!.x - b!.x, a!.y - b!.y);
  };
  function claim() {
    if (!moved) handlers.user();
    moved = true;
  }
  function down(event: PointerEvent) {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    if (!pointers.size) {
      start = { x: event.clientX, y: event.clientY, time: event.timeStamp };
      moved = false;
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }
  function move(event: PointerEvent) {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    if (pointers.size === 1) {
      if (!moved) {
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (Math.hypot(dx, dy) < DRAG_PX) return;
        // 페이지 안에서 세로로 끄는 손가락은 스크롤이다.
        if (event.pointerType === "touch" && !handlers.captured() && Math.abs(dy) > Math.abs(dx)) return;
      }
      claim();
      handlers.drag(event.clientX - last.x, event.clientY - last.y);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    } else {
      const before = spread();
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const after = spread();
      claim();
      if (before > 0 && after > 0) handlers.zoom(before / after);
    }
  }
  function end(event: PointerEvent) {
    if (!pointers.delete(event.pointerId)) return;
    if (event.type === "pointerup" && !pointers.size && !moved && event.timeStamp - start.time < TAP_MS) {
      const box = canvas.getBoundingClientRect();
      handlers.tap(event.clientX - box.left, event.clientY - box.top);
    }
  }
  function wheel(event: WheelEvent) {
    if (!handlers.wheel(event)) return;
    event.preventDefault();
    handlers.user();
    handlers.zoom(Math.exp(event.deltaY * (event.deltaMode === 1 ? 16 : 1) * 0.0012));
  }
  canvas.style.touchAction = handlers.captured() ? "none" : "pan-y";
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("wheel", wheel, { passive: false });
  return () => {
    canvas.removeEventListener("pointerdown", down);
    canvas.removeEventListener("pointermove", move);
    canvas.removeEventListener("pointerup", end);
    canvas.removeEventListener("pointercancel", end);
    canvas.removeEventListener("wheel", wheel);
  };
}
