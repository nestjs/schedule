import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Cron, Interval, Timeout } from '../../lib/decorators/index.js';
import { ScheduleModule } from '../../lib/schedule.module.js';
import { SchedulerRegistry } from '../../lib/scheduler.registry.js';

const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;

// setTimeout() and setInterval() fire a delay of more than 2^31-1 ms (about
// 24.8 days) after 1 ms
describe('Delays longer than a timer supports', () => {
  const handler = vi.fn();
  let app: INestApplication;

  const start = async (provider: Type) => {
    const module = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [provider],
    }).compile();

    app = module.createNestApplication();
    vi.useFakeTimers();
    await app.init();
  };

  beforeEach(() => {
    handler.mockClear();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await app.close();
  });

  it('should run an interval once per period', async () => {
    class IntervalService {
      @Interval(30 * DAY)
      handle() {
        handler();
      }
    }
    await start(IntervalService);

    vi.advanceTimersByTime(SECOND);
    expect(handler).not.toHaveBeenCalled();

    vi.advanceTimersByTime(30 * DAY - SECOND - 1);
    expect(handler).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(handler).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(30 * DAY);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('should run a timeout once, after its delay', async () => {
    class TimeoutService {
      @Timeout(60 * DAY)
      handle() {
        handler();
      }
    }
    await start(TimeoutService);

    vi.advanceTimersByTime(60 * DAY - 1);
    expect(handler).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(handler).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60 * DAY);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('should not start a cron job before its initial delay', async () => {
    class CronService {
      @Cron('0 0 0 * * *', { initialDelay: 30 * DAY })
      handle() {
        handler();
      }
    }
    await start(CronService);

    vi.advanceTimersByTime(29 * DAY);
    expect(handler).not.toHaveBeenCalled();

    vi.advanceTimersByTime(3 * DAY);
    expect(handler).toHaveBeenCalled();
  });

  it('should never run a timeout with an infinite delay', async () => {
    class InfiniteTimeoutService {
      @Timeout(Infinity)
      handle() {
        handler();
      }
    }
    await start(InfiniteTimeoutService);

    vi.advanceTimersByTime(365 * DAY);
    expect(handler).not.toHaveBeenCalled();
  });

  it('should stop when deleted from the registry', async () => {
    class DeletedService {
      @Interval('interval', 30 * DAY)
      handleInterval() {
        handler();
      }

      @Timeout('timeout', 60 * DAY)
      handleTimeout() {
        handler();
      }
    }
    await start(DeletedService);
    const registry = app.get(SchedulerRegistry);

    vi.advanceTimersByTime(SECOND);
    expect(handler).not.toHaveBeenCalled();

    vi.advanceTimersByTime(26 * DAY);
    registry.deleteInterval('interval');
    registry.deleteTimeout('timeout');

    vi.advanceTimersByTime(120 * DAY);
    expect(handler).not.toHaveBeenCalled();
  });
});
