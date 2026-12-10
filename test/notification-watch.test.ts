import { describe, expect, it } from 'vitest';
import { createNotificationWatch, NOTIFICATION_KEEP_MS, NOTIFICATION_MAX, type Banner } from '../src/main/notifications.js';

const frame = { x: 1100, y: 40, width: 340, height: 70 };
const banner = (...texts: string[]): Banner => ({ texts, frame });

function stand(enabled = true) {
  let now = 1_000_000;
  let showing: Banner[] = [];
  let on = enabled;
  const watch = createNotificationWatch({ read: async () => showing, enabled: () => on, now: () => now });
  return { watch, show: (...b: Banner[]) => { showing = b; }, advance: (ms: number) => { now += ms; }, turn: (v: boolean) => { on = v; } };
}

describe('notification banners, kept a while', () => {
  it('keeps each banner once, newest first, after it has left the screen', async () => {
    const s = stand();
    s.show(banner('WhatsApp', 'Sam', 'still on for 6?'));
    await s.watch.poll();
    await s.watch.poll();
    s.advance(5_000);
    s.show(banner('Mail', 'Invoice'));
    await s.watch.poll();
    s.show();
    await s.watch.poll();
    expect(s.watch.recent().map((b) => b.texts[0])).toEqual(['Mail', 'WhatsApp']);
  });

  it('hands the newest one out once', async () => {
    const s = stand();
    s.show(banner('WhatsApp', 'Sam'));
    await s.watch.poll();
    expect(s.watch.fresh()).toEqual(['WhatsApp', 'Sam']);
    expect(s.watch.fresh()).toBeNull();
  });

  it('forgets them after a while, keeps only a few, and reads and keeps nothing while paused', async () => {
    const s = stand();
    for (let i = 0; i < NOTIFICATION_MAX + 2; i++) {
      s.show(banner(`App ${i}`));
      await s.watch.poll();
      s.advance(1_000);
    }
    expect(s.watch.recent()).toHaveLength(NOTIFICATION_MAX);
    s.advance(NOTIFICATION_KEEP_MS + 1);
    expect(s.watch.recent()).toEqual([]);
    s.show(banner('WhatsApp'));
    await s.watch.poll();
    s.turn(false);
    await s.watch.poll();
    expect(s.watch.recent()).toEqual([]);
  });
});
