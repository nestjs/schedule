import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { INestApplication, Injectable, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Interval } from '../../lib/decorators/index.js';
import { DUPLICATE_SCHEDULER } from '../../lib/schedule.messages.js';
import { ScheduleModule } from '../../lib/schedule.module.js';
import { SchedulerRegistry } from '../../lib/scheduler.registry.js';
import { AppModule } from '../src/app.module.js';
import { IntervalService } from '../src/interval.service.js';
import { nullPrototypeObjectProvider } from '../src/null-prototype-object.provider.js';
import { RequestScopedIntervalService } from '../src/request-scoped-interval.service.js';

describe('Interval', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule.registerInterval()],
    }).compile();

    app = module.createNestApplication();
    vi.useFakeTimers();
  });

  it(`should schedule "interval"`, async () => {
    const service = app.get(IntervalService);

    expect(service.called).toBeFalsy();

    await app.init();
    vi.runAllTimers();

    expect(service.called).toBeTruthy();
  });

  it(`should return interval id by name`, async () => {
    await app.init();
    const registry = app.get(SchedulerRegistry);
    expect(registry.getInterval('test')).not.toBeUndefined();
  });

  it(`should support generic type parameter for getInterval`, async () => {
    await app.init();
    const registry = app.get(SchedulerRegistry);
    const interval = registry.getInterval<NodeJS.Timeout>('test');
    expect(interval).not.toBeUndefined();
  });

  it(`should add dynamic interval`, async () => {
    const service = app.get(IntervalService);
    await app.init();
    service.addInterval();
    const registry = app.get(SchedulerRegistry);
    expect(registry.getInterval('dynamic')).not.toBeUndefined();
  });

  it(`should return dynamic interval`, async () => {
    const service = app.get(IntervalService);
    await app.init();
    service.addInterval();

    const registry = app.get(SchedulerRegistry);
    const intervals = registry.getIntervals();
    expect(intervals).toContain('dynamic');

    const interval = registry.getInterval('dynamic');
    expect(interval).toBeDefined();
  });

  it(`should delete dynamic interval`, async () => {
    const service = app.get(IntervalService);
    await app.init();
    service.addInterval();

    const registry = app.get(SchedulerRegistry);
    let interval = registry.getInterval('dynamic');
    expect(interval).toBeDefined();

    registry.deleteInterval('dynamic');
    try {
      interval = registry.getInterval('dynamic');
    } catch (e) {
      expect(e.message).toEqual(
        'No Interval was found with the given name (dynamic). Check that you created one with a decorator or with the create API.',
      );
    }
  });

  it(`should initialize when the consuming module contains a provider with a null prototype`, async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule.registerInterval()],
      providers: [nullPrototypeObjectProvider],
    }).compile();
    app = module.createNestApplication();

    const instance = await app.init();
    expect(instance).toBeDefined();
  });

  it('should register a named interval once when the provider has a useExisting alias', async () => {
    @Injectable()
    class NamedService {
      @Interval('aliased', 1000)
      handleInterval() {}
    }

    const module = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [
        NamedService,
        { provide: 'ALIAS', useExisting: NamedService },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();

    expect(app.get(SchedulerRegistry).getIntervals()).toEqual(['aliased']);
  });

  it('should register an unnamed interval once when the provider has a useExisting alias', async () => {
    @Injectable()
    class UnnamedService {
      @Interval(1000)
      handleInterval() {}
    }

    const module = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [
        UnnamedService,
        { provide: 'ALIAS', useExisting: UnnamedService },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();

    expect(app.get(SchedulerRegistry).getIntervals()).toHaveLength(1);
  });

  it('should register a named interval once when a factory provider returns its instance', async () => {
    @Injectable()
    class NamedService {
      @Interval('picked', 1000)
      handleInterval() {}
    }

    const module = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [
        NamedService,
        {
          provide: 'PICKED',
          useFactory: (service: NamedService) => service,
          inject: [NamedService],
        },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();

    expect(app.get(SchedulerRegistry).getIntervals()).toEqual(['picked']);
  });

  it('should register an unnamed interval once when a factory provider returns its instance', async () => {
    @Injectable()
    class UnnamedService {
      @Interval(1000)
      handleInterval() {}
    }

    const module = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [
        UnnamedService,
        {
          provide: 'PICKED',
          useFactory: (service: UnnamedService) => service,
          inject: [UnnamedService],
        },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();

    expect(app.get(SchedulerRegistry).getIntervals()).toHaveLength(1);
  });

  it('should clean up dynamic intervals on application shutdown', async () => {
    const service = app.get(IntervalService);
    await app.init();
    service.addInterval();

    const registry = app.get(SchedulerRegistry);

    await app.close();

    expect(registry.getIntervals().length).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('should return true for dynamic interval', async () => {
    const service: IntervalService = app.get(IntervalService);
    await app.init();

    service.addInterval();
    expect(service.doesExist('dynamic')).toEqual(true);
  });

  it('should return false for dynamic interval', async () => {
    const service: IntervalService = app.get(IntervalService);
    await app.init();
    expect(service.doesExist('dynamic')).toEqual(false);
  });

  it(`should not log a warning when the provider is not request scoped`, async () => {
    const logger = {
      log: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
    };
    Logger.overrideLogger(logger);
    vi.spyOn(logger, 'warn');

    await app.init();

    expect(logger.warn).not.toHaveBeenCalledWith();
  });

  it.each(['__proto__', 'constructor', 'toString'])(
    'should run and clean up an interval named %s',
    async (name) => {
      const onTick = vi.fn();

      @Injectable()
      class NamedService {
        @Interval(name, 1000)
        handleTick() {
          onTick();
        }
      }

      const module = await Test.createTestingModule({
        imports: [ScheduleModule.forRoot()],
        providers: [NamedService],
      }).compile();
      app = module.createNestApplication();
      await app.init();

      const registry = app.get(SchedulerRegistry);
      expect(registry.getInterval(name)).toBeDefined();
      await vi.advanceTimersByTimeAsync(1000);
      expect(onTick).toHaveBeenCalledTimes(1);

      await app.close();
      expect(registry.doesExist('interval', name)).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(1000);
      expect(onTick).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['shared', '__proto__'])(
    'should reject duplicate interval name %s',
    async (name) => {
      @Injectable()
      class FirstService {
        @Interval(name, 2500)
        handleInterval() {}
      }

      @Injectable()
      class SecondService {
        @Interval(name, 2500)
        handleInterval() {}
      }

      const module = await Test.createTestingModule({
        imports: [ScheduleModule.forRoot()],
        providers: [FirstService, SecondService],
      }).compile();

      await expect(module.createNestApplication().init()).rejects.toThrow(
        DUPLICATE_SCHEDULER('Interval', name),
      );
    },
  );

  afterEach(async () => {
    await app.close();
  });
});

describe('Interval - Request Scoped', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule.registerRequestScopedInterval()],
    }).compile();

    app = module.createNestApplication();
    vi.useFakeTimers();
  });

  it(`should log a warning when trying to register an interval in a request scoped provider`, async () => {
    const logger = {
      log: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
    };
    Logger.overrideLogger(logger);
    vi.spyOn(logger, 'warn');

    await app.init();
    const registry = app.get(SchedulerRegistry);

    expect(registry.getIntervals()).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'Cannot register interval "RequestScopedIntervalService@handleInterval" because it is defined in a non static provider.',
      'Scheduler',
    );
  });

  afterEach(async () => {
    await app.close();
  });
});
