import { describe, expect, it, vi } from 'vitest';
import { fairyMenuTemplate, registerQuit } from '../src/main/quit.js';

describe('registerQuit', () => {
  it("calls app.quit once when the renderer sends 'app:quit'", () => {
    const handlers = new Map<string, () => void>();
    const app = { quit: vi.fn() };
    registerQuit({ on: (channel, fn) => handlers.set(channel, fn) }, app);
    handlers.get('app:quit')?.();
    expect(app.quit).toHaveBeenCalledTimes(1);
  });
});

describe('fairyMenuTemplate', () => {
  const make = () => {
    const actions = { openChat: vi.fn(), openSettings: vi.fn(), quit: vi.fn() };
    return { actions, items: fairyMenuTemplate(actions) };
  };
  const click = (items: ReturnType<typeof fairyMenuTemplate>, label: string) =>
    (items.find((i) => i.label === label)?.click as (() => void) | undefined)?.();

  it("quits from 'Quit Navi'", () => {
    const { actions, items } = make();
    click(items, 'Quit Navi');
    expect(actions.quit).toHaveBeenCalledTimes(1);
  });

  it("opens the chat from 'Chat with Navi'", () => {
    const { actions, items } = make();
    click(items, 'Chat with Navi');
    expect(actions.openChat).toHaveBeenCalledTimes(1);
  });

  it('lists chat, settings, a separator, then quit', () => {
    expect(make().items.map((i) => i.label ?? i.type)).toEqual([
      'Chat with Navi',
      'Settings…',
      'separator',
      'Quit Navi',
    ]);
  });
});
