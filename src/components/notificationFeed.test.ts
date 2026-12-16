import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NotificationItem } from '../api/notifications';
import { createNotificationFeed, NOTIFICATION_TOAST_MS } from './notificationFeed';

const item = (id: string, readAt: string | null = null): NotificationItem => ({
  notificationId: id, type: 'SWAP_PENDING_APPROVAL', title: `Title ${id}`, message: `Message ${id}`,
  severity: null, taskId: null, eventId: null, createdAt: '2026-11-25T00:00:00Z', readAt,
});

describe('notification feed', () => {
  afterEach(() => vi.useRealTimers());

  it('counts unread, treats the first load as history and pops new notifications for 3 seconds', async () => {
    vi.useFakeTimers();
    const fetchItems = vi.fn()
      .mockResolvedValueOnce([item('a'), item('b', '2026-11-25T00:00:00Z')])
      .mockResolvedValueOnce([item('c'), item('a'), item('b', '2026-11-25T00:00:00Z')]);
    const feed = createNotificationFeed(fetchItems, () => 'user-1');

    await feed.refresh();
    expect(feed.getSnapshot()).toMatchObject({ unread: 1, toasts: [] });

    await feed.refresh();
    expect(feed.getSnapshot().unread).toBe(2);
    expect(feed.getSnapshot().toasts).toEqual([{ id: 'c', title: 'Title c', message: 'Message c' }]);

    vi.advanceTimersByTime(NOTIFICATION_TOAST_MS);
    expect(feed.getSnapshot().toasts).toEqual([]);
  });

  it('starts over for a different signed-in user', async () => {
    let user = 'user-1';
    const fetchItems = vi.fn().mockResolvedValueOnce([item('a')]).mockResolvedValueOnce([item('x'), item('y')]);
    const feed = createNotificationFeed(fetchItems, () => user);
    await feed.refresh();
    user = 'user-2';
    await feed.refresh();
    expect(feed.getSnapshot()).toMatchObject({ unread: 2, toasts: [] });
  });

  it('refreshes again when a read completes while the previous poll is in flight', async () => {
    let finish: (items: NotificationItem[]) => void = () => {};
    const fetchItems = vi.fn().mockImplementationOnce(() => new Promise<NotificationItem[]>((resolve) => { finish = resolve; }))
      .mockResolvedValue([item('a', '2026-12-01T00:00:00Z')]);
    const feed = createNotificationFeed(fetchItems, () => 'user-1');
    const first = feed.refresh();
    await feed.refresh();
    finish([item('a')]);
    await first;
    await Promise.resolve();
    expect(fetchItems).toHaveBeenCalledTimes(2);
    expect(feed.getSnapshot().unread).toBe(0);
  });
  it('shares the fallback timer and aborts when the last consumer leaves', async () => {
    vi.useFakeTimers();
    const fetchItems = vi.fn().mockResolvedValue([item('a')]);
    const feed = createNotificationFeed(fetchItems, () => 'user-1');
    const leaveA = feed.subscribe(() => {});
    const leaveB = feed.subscribe(() => {});
    await Promise.resolve();
    expect(fetchItems).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchItems).toHaveBeenCalledTimes(2);
    leaveA();
    leaveB();
    expect(fetchItems.mock.calls[1][0].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetchItems).toHaveBeenCalledTimes(2);
  });

  it('keeps acknowledged rows read when an older snapshot arrives', async () => {
    const feed = createNotificationFeed(async () => [item('a')], () => 'user-1');
    await feed.refresh();
    feed.acknowledge(['a'], '2026-12-01T00:00:00Z');
    await feed.refresh();
    expect(feed.getSnapshot().unread).toBe(0);
    expect(feed.getSnapshot().items[0].readAt).toBe('2026-12-01T00:00:00Z');
  });

});
