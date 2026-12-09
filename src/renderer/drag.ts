/**
 * Holding the glass of the pill or a panel, anywhere that is not a control, drags them both
 * (main/chat-window.ts moves the pill, and the panel follows it). Main reads the cursor itself,
 * so this only says when a drag starts, moves and ends.
 */

const CONTROLS = 'input, textarea, select, button, a, label, summary, svg, [role="button"], [contenteditable], .switch';

export type DragPhase = 'start' | 'move' | 'end';

/**
 * `grip`: when given, only a press it says yes to starts a drag (a panel's top bar), so the rest
 * of the area keeps its text selectable.
 */
export function makeDraggable(area: HTMLElement, send: (phase: DragPhase) => void, grip?: (e: PointerEvent) => boolean): void {
  let dragging: number | null = null;
  area.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as Element | null)?.closest(CONTROLS)) return;
    if (grip !== undefined && !grip(e)) return;
    e.preventDefault();
    dragging = e.pointerId;
    area.setPointerCapture(e.pointerId);
    send('start');
  });
  area.addEventListener('pointermove', (e) => {
    if (e.pointerId === dragging) send('move');
  });
  const end = (e: PointerEvent): void => {
    if (e.pointerId !== dragging) return;
    dragging = null;
    send('end');
  };
  area.addEventListener('pointerup', end);
  area.addEventListener('pointercancel', end);
}
