import {
  BeforeApplicationShutdown,
  Injectable,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { CronCallback, CronJob, CronJobParams } from 'cron';
import { CronOptions } from './decorators/cron.decorator.js';
import { DUPLICATE_SCHEDULER } from './schedule.messages.js';
import { SchedulerRegistry } from './scheduler.registry.js';

type TargetHost = { target: Function };
type TimeoutHost = { timeout: number };
type RefHost<T> = { ref?: T };

type CronOptionsHost = {
  options: CronOptions & Record<'cronTime', CronJobParams['cronTime']>;
};

type IntervalOptions = TargetHost & TimeoutHost & RefHost<number>;
type TimeoutOptions = TargetHost & TimeoutHost & RefHost<number>;
type CronJobOptions = TargetHost &
  CronOptionsHost &
  RefHost<CronJob> & { initialDelayRef?: ReturnType<typeof setTimeout> };

@Injectable()
export class SchedulerOrchestrator
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly cronJobs: Record<string, CronJobOptions> =
    Object.create(null);
  private readonly timeouts: Record<string, TimeoutOptions> =
    Object.create(null);
  private readonly intervals: Record<string, IntervalOptions> =
    Object.create(null);

  constructor(private readonly schedulerRegistry: SchedulerRegistry) {}

  onApplicationBootstrap() {
    this.mountTimeouts();
    this.mountIntervals();
    this.mountCron();
  }

  beforeApplicationShutdown() {
    this.clearTimeouts();
    this.clearIntervals();
    return this.closeCronJobs();
  }

  mountIntervals() {
    const intervalKeys = Object.keys(this.intervals);
    intervalKeys.forEach((key) => {
      const options = this.intervals[key];
      const intervalRef = setInterval(options.target, options.timeout);

      options.ref = intervalRef;
      this.schedulerRegistry.addInterval(key, intervalRef);
    });
  }

  mountTimeouts() {
    const timeoutKeys = Object.keys(this.timeouts);
    timeoutKeys.forEach((key) => {
      const options = this.timeouts[key];
      const timeoutRef = setTimeout(options.target, options.timeout);

      options.ref = timeoutRef;
      this.schedulerRegistry.addTimeout(key, timeoutRef);
    });
  }

  mountCron() {
    const cronKeys = Object.keys(this.cronJobs);
    cronKeys.forEach((key) => {
      const { options, target } = this.cronJobs[key];
      const cronJob = CronJob.from({
        ...options,
        onTick: target as CronCallback<null, false>,
        start: !options.disabled && !options.initialDelay,
      });

      this.cronJobs[key].ref = cronJob;
      this.schedulerRegistry.addCronJob(key, cronJob);

      if (options.initialDelay && options.initialDelay > 0 && !options.disabled) {
        // The job is not running yet, so "stop()" alone would not prevent the
        // pending start. "setTime()" calls "stop()" once internally, which must
        // not count as a request to stop the job.
        let stopCalls = 0;
        const { stop, setTime } = cronJob;
        cronJob.stop = () => {
          stopCalls++;
          return stop.call(cronJob);
        };
        cronJob.setTime = (time) => {
          setTime.call(cronJob, time);
          stopCalls--;
        };

        this.cronJobs[key].initialDelayRef = setTimeout(() => {
          // Only start the job if it is still the one registered under this
          // name: the job may have been deleted while the delay was pending,
          // and a different job may even have been registered under the same
          // name afterwards. Starting the captured reference would resurrect
          // the deleted job and run both jobs in parallel.
          if (
            stopCalls === 0 &&
            this.schedulerRegistry.doesExist('cron', key) &&
            this.schedulerRegistry.getCronJob(key) === cronJob
          ) {
            cronJob.start();
          }
        }, options.initialDelay);
      }
    });
  }

  clearTimeouts() {
    this.schedulerRegistry
      .getTimeouts()
      .forEach((key) => this.schedulerRegistry.deleteTimeout(key));
  }

  clearIntervals() {
    this.schedulerRegistry
      .getIntervals()
      .forEach((key) => this.schedulerRegistry.deleteInterval(key));
  }

  async closeCronJobs() {
    Object.values(this.cronJobs).forEach(({ initialDelayRef }) => {
      if (initialDelayRef !== undefined) {
        clearTimeout(initialDelayRef);
      }
    });
    const cronJobs = this.schedulerRegistry.getCronJobs();
    const completions: ReturnType<CronJob['stop']>[] = [];
    // Stop every job before waiting for callbacks that opted into completion.
    // Snapshot names because onComplete can synchronously register new jobs.
    for (const name of Array.from(cronJobs.keys())) {
      const cronJob = this.schedulerRegistry.getCronJob(name);
      completions.push(cronJob.stop());
      cronJobs.delete(name);
    }
    await Promise.all(completions);
  }

  addTimeout(methodRef: Function, timeout: number, name: string = crypto.randomUUID()) {
    if (Object.hasOwn(this.timeouts, name)) {
      throw new Error(DUPLICATE_SCHEDULER('Timeout', name));
    }
    this.timeouts[name] = {
      target: methodRef,
      timeout,
    };
  }

  addInterval(methodRef: Function, timeout: number, name: string = crypto.randomUUID()) {
    if (Object.hasOwn(this.intervals, name)) {
      throw new Error(DUPLICATE_SCHEDULER('Interval', name));
    }
    this.intervals[name] = {
      target: methodRef,
      timeout,
    };
  }

  addCron(
    methodRef: Function,
    options: CronOptions & Record<'cronTime', CronJobParams['cronTime']>,
  ) {
    const name = options.name || crypto.randomUUID();
    if (Object.hasOwn(this.cronJobs, name)) {
      throw new Error(DUPLICATE_SCHEDULER('Cron Job', name));
    }
    this.cronJobs[name] = {
      target: methodRef,
      options,
    };
  }
}
