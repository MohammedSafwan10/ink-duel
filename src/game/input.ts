import type { Input, Shot } from '../core/match';

const KEYS: Record<string, Shot> = { Space: 'clear', KeyJ: 'clear', KeyK: 'smash', KeyL: 'drop' };

export function createInput(stickZone: HTMLElement, onGesture: () => void) {
  const down = new Set<string>();
  let queued: Shot | null = null;
  let dash = false;
  const stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0 };
  const knob = stickZone.querySelector<HTMLElement>('.knob')!;

  addEventListener('keydown', (e) => {
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    onGesture();
    down.add(e.code);
    if (KEYS[e.code] && !e.repeat) queued = KEYS[e.code];
    if (e.code.startsWith('Shift') && !e.repeat) dash = true;
  });
  addEventListener('keyup', (e) => down.delete(e.code));
  addEventListener('blur', () => { down.clear(); stick.id = -1; stick.x = stick.y = 0; });
  addEventListener('contextmenu', (e) => e.preventDefault());

  const canvas = document.querySelector('canvas')!;
  canvas.addEventListener('pointerdown', (e) => {
    onGesture();
    if (e.pointerType === 'mouse') queued = e.button === 2 ? 'smash' : e.button === 1 ? 'drop' : 'clear';
  });
  document.querySelectorAll<HTMLElement>('[data-shot]').forEach((b) =>
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); onGesture(); queued = b.dataset.shot as Shot; }));

  stickZone.addEventListener('pointerdown', (e) => {
    onGesture();
    stickZone.setPointerCapture(e.pointerId);
    Object.assign(stick, { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: 0, y: 0 });
  });
  stickZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stick.id) return;
    const dx = (e.clientX - stick.x0) / 50, dy = (e.clientY - stick.y0) / 50;
    const len = Math.max(1, Math.hypot(dx, dy));
    stick.x = dx / len;
    stick.y = dy / len;
    knob.style.transform = `translate(${stick.x * 34}px, ${stick.y * 34}px)`;
  });
  const release = (e: PointerEvent) => {
    if (e.pointerId !== stick.id) return;
    stick.id = -1;
    stick.x = stick.y = 0;
    knob.style.transform = '';
  };
  stickZone.addEventListener('pointerup', release);
  stickZone.addEventListener('pointercancel', release);

  document.querySelector('[data-dash]')?.addEventListener('pointerdown', (e) => { e.preventDefault(); onGesture(); dash = true; });

  const axis = (neg: string[], pos: string[]) => (pos.some((k) => down.has(k)) ? 1 : 0) - (neg.some((k) => down.has(k)) ? 1 : 0);

  return {
    /** one simulation step's worth of input; a queued shot is consumed once */
    read(): Input {
      const shot = queued;
      queued = null;
      const burst = dash;
      dash = false;
      return {
        dash: burst,
        mx: axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) || stick.x,
        mz: axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']) || stick.y,
        shot,
        assist: true,
      };
    },
    clear() { queued = null; dash = false; },
  };
}
