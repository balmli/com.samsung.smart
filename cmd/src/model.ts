import type {LocalInterface, PortResult, SsdpResponse} from './network';

export type DriverId = 'Samsung' | 'SamsungEncrypted' | 'SamsungLegacy';

/** Names as shown in the Homey app when adding a device. */
export const DRIVER_NAMES: Record<DriverId, string> = {
    Samsung: 'Samsung',
    SamsungEncrypted: 'Samsung (encrypted)',
    SamsungLegacy: 'Samsung (legacy)',
};

export type CheckStatus = 'pass' | 'fail' | 'warn' | 'skip' | 'info';

export type CheckId =
    | 'network'
    | 'find'
    | 'ports'
    | 'info'
    | 'pair'
    | 'keys'
    | 'mute'
    | 'volume'
    | 'apps'
    | 'netflix'
    | 'youtube'
    | 'poweroff'
    | 'wol';

export interface CheckResult {
    id: CheckId;
    title: string;
    status: CheckStatus;
    summary: string;
    details?: string[];
}

export interface Detection {
    driver?: DriverId;
    reason: string;
    modelName?: string;
    modelClass?: string;
    unsupported?: string;
}

export interface TvDescription {
    location: string;
    friendlyName?: string;
    manufacturer?: string;
    modelName?: string;
    modelNumber?: string;
    modelDescription?: string;
    productCap?: string;
    services: string[];
}

export interface AppLaunchResult {
    name: string;
    installedAs?: {appId: string; name: string};
    launch?: {ok: boolean; via?: string; error?: string};
    retryWithInstalledId?: {ok: boolean; error?: string};
    remoteLaunch?: {ok: boolean; appId: string; error?: string};
    running?: boolean | string;
    seenOnTv?: string;
    closed?: {ok: boolean; error?: string};
}

export interface WakeAttempt {
    method: string;
    sent: boolean;
    error?: string;
    cameOnAfterSeconds?: number;
}

export interface Report {
    toolVersion: string;
    startedAt: Date;
    finishedAt?: Date;
    stoppedEarly?: boolean;
    fatalError?: string;
    computer: {os: string; osVersion: string; arch: string; node: string};
    options: Record<string, unknown>;
    network: {
        interfaces: LocalInterface[];
        localAddress?: string;
        sameSubnet?: boolean;
    };
    discovery: {
        ssdp: SsdpResponse[];
        scanned: {ip: string; ports: number[]}[];
        candidates: Candidate[];
        chosenBy?: string;
    };
    tv: {
        ip?: string;
        ports: PortResult[];
        apiV2?: any;
        apiV2Error?: string;
        ms10?: any;
        ms10Error?: string;
        descriptions: TvDescription[];
        detection?: Detection;
        macFromArp?: string;
        macFromTv?: string;
        macUsed?: string;
        installedApps?: {appId: string; name: string}[];
        upnp?: {found: boolean; volume?: number; mute?: boolean; setWorked?: boolean};
        apps: AppLaunchResult[];
        wake: WakeAttempt[];
    };
    checks: CheckResult[];
}

export interface Candidate {
    ip: string;
    name?: string;
    model?: string;
    source: string;
}

export function newReport(toolVersion: string, computer: Report['computer'], options: Record<string, unknown>): Report {
    return {
        toolVersion,
        startedAt: new Date(),
        computer,
        options,
        network: {interfaces: []},
        discovery: {ssdp: [], scanned: [], candidates: []},
        tv: {ports: [], descriptions: [], apps: [], wake: []},
        checks: [],
    };
}

export function addCheck(report: Report, check: CheckResult) {
    const existing = report.checks.findIndex(c => c.id === check.id);
    if (existing >= 0) {
        report.checks[existing] = check;
    } else {
        report.checks.push(check);
    }
}

export function getCheck(report: Report, id: CheckId): CheckResult | undefined {
    return report.checks.find(c => c.id === id);
}

/** Port numbers worth checking on a Samsung TV, and what they are used for. */
export const TV_PORTS: {port: number; use: string}[] = [
    {port: 8001, use: 'Remote control API (TVs from 2016)'},
    {port: 8002, use: 'Secure remote control API (TVs from 2018)'},
    {port: 8000, use: 'Encrypted remote control (H/J models, 2014-2015)'},
    {port: 8080, use: 'Starting apps such as Netflix and YouTube (DIAL)'},
    {port: 9197, use: 'Volume control and media (UPnP, newer TVs)'},
    {port: 7676, use: 'Volume control and media (UPnP, older TVs)'},
    {port: 55000, use: 'Remote control on older TVs (2010-2013)'},
    {port: 52235, use: 'Older TV services (UPnP)'},
];
