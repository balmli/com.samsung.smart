import type {ClientSet} from './clients';
import type {CaptureLog} from './log';
import type {Report} from './model';

export interface Options {
    ip?: string;
    mac?: string;
    out?: string;
    skipPower: boolean;
    skipApps: boolean;
    verbose: boolean;
}

export interface Context {
    report: Report;
    log: CaptureLog;
    options: Options;
    clients?: ClientSet;
}

export const TOTAL_STEPS = 9;
