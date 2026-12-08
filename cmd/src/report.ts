import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {Advice, buildAdvice} from './advice';
import {modelYear} from './detect';
import type {CaptureLog} from './log';
import {CheckStatus, DRIVER_NAMES, Report, TV_PORTS} from './model';

const STATUS_TEXT: Record<CheckStatus, string> = {
    pass: 'OK',
    fail: 'FAILED',
    warn: 'WARNING',
    skip: 'skipped',
    info: 'info',
};

const ADVICE_PREFIX: Record<Advice['level'], string> = {
    action: '**To do:**',
    info: 'Note:',
    ok: 'OK:',
};

const SECRET_KEYS = /^(token|ssid|aeskey|identityaeskey|sessionid|identitysessionid)$/i;

/** Copy of an object with Wi-Fi names, tokens and keys replaced. */
export function redactObject(value: any): any {
    if (Array.isArray(value)) {
        return value.map(redactObject);
    }
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value).map(([k, v]) => [k, SECRET_KEYS.test(k) ? '<redacted>' : redactObject(v)]),
        );
    }
    if (typeof value === 'string' && value.startsWith('{')) {
        // /api/v2/ has JSON inside a string ("isSupport")
        try {
            return JSON.stringify(redactObject(JSON.parse(value)));
        } catch {}
    }
    return value;
}

function cell(value: unknown): string {
    if (value === undefined || value === null || value === '') {
        return '-';
    }
    return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function table(headers: string[], rows: unknown[][]): string {
    return [
        `| ${headers.join(' | ')} |`,
        `| ${headers.map(() => '---').join(' | ')} |`,
        ...rows.map(r => `| ${r.map(cell).join(' | ')} |`),
    ].join('\n');
}

function json(value: unknown): string {
    return ['```json', JSON.stringify(redactObject(value), null, 2), '```'].join('\n');
}

function details(summary: string, body: string): string {
    return ['<details>', `<summary>${summary}</summary>`, '', body, '', '</details>'].join('\n');
}

export function tvFacts(report: Report): [string, unknown][] {
    const v2 = report.tv.apiV2;
    const d = v2?.device;
    const ms = report.tv.ms10;
    const desc = report.tv.descriptions.find(x => x.productCap) ?? report.tv.descriptions[0];
    const bool = (v?: string) => (v === undefined ? undefined : v === 'true' ? 'yes' : 'no');
    return [
        ['IP address', report.tv.ip],
        ['Name', v2?.name ?? d?.name ?? ms?.DeviceName ?? desc?.friendlyName],
        ['Model', d?.modelName ?? ms?.ModelName ?? desc?.modelName],
        ['Model number (UPnP)', desc?.modelNumber],
        ['Model year', modelYear(v2, desc?.productCap)],
        ['Platform code', d?.model ?? ms?.Model],
        ['Operating system', d?.OS],
        ['Firmware', [d?.firmwareVersion, ms?.FirmwareVersion].find(f => f && f !== 'Unknown') ?? d?.firmwareVersion],
        ['Remote API version', v2?.version],
        ['Device type', v2?.type ?? d?.type],
        ['Network type', d?.networkType ?? ms?.NetworkType],
        ['Power state', d?.PowerState],
        ['Secure connection (TokenAuthSupport)', bool(d?.TokenAuthSupport)],
        ['Frame TV (FrameTVSupport)', bool(d?.FrameTVSupport)],
        ['Resolution', d?.resolution ?? ms?.Resolution],
        ['Developer mode', d?.developerMode ?? ms?.DeveloperMode],
        ['MAC address (seen by this computer)', report.tv.macFromArp],
        ['MAC address (reported by the TV)', report.tv.macFromTv],
        ['MAC address used for Wake-on-LAN', report.tv.macUsed],
        ['UPnP product capabilities', desc?.productCap],
        ['Answers /api/v2/ (Samsung driver)', v2 ? 'yes' : `no (${report.tv.apiV2Error ?? 'no answer'})`],
        ['Answers /ms/1.0/ (encrypted driver)', ms ? 'yes' : `no (${report.tv.ms10Error ?? 'no answer'})`],
    ];
}

export function renderReport(report: Report, log: CaptureLog, advice: Advice[] = buildAdvice(report)): string {
    const lines: string[] = [];
    const push = (...text: string[]) => lines.push(...text);
    const detection = report.tv.detection;

    push('# Samsung TV diagnostics report', '');
    push(
        'Made by the diagnostics tool for the Samsung SmartTV app for Homey. You can read this file before you share it.',
        '',
    );
    push(
        table(
            ['', ''],
            [
                ['Created', report.startedAt.toISOString()],
                ['Tool version', report.toolVersion],
                [
                    'Computer',
                    `${report.computer.os} ${report.computer.osVersion} (${report.computer.arch}), Node.js ${report.computer.node}`,
                ],
                ['Options', Object.keys(report.options).length ? JSON.stringify(report.options) : 'none'],
                [
                    'Completed',
                    report.stoppedEarly
                        ? 'No, stopped early'
                        : report.fatalError
                          ? `No, error: ${report.fatalError}`
                          : 'Yes',
                ],
            ],
        ),
        '',
    );

    push('## Summary', '');
    push(
        `**Homey driver for this TV:** ${detection?.driver ? DRIVER_NAMES[detection.driver] : 'none found'}${detection ? ` (${detection.reason})` : ''}`,
        '',
    );
    push(
        table(
            ['Test', 'Result', 'Details'],
            report.checks.map(c => [c.title, STATUS_TEXT[c.status], [c.summary, ...(c.details ?? [])].join(' / ')]),
        ),
        '',
    );

    push('## What to do next', '');
    for (const a of advice) {
        push(`- ${ADVICE_PREFIX[a.level]} ${a.text}`);
    }
    push('');

    if (report.tv.ip) {
        push('## TV', '');
        push(table(['', ''], tvFacts(report)), '');

        if (report.tv.ports.length) {
            push('## Network ports on the TV', '');
            push(
                table(
                    ['Port', 'State', 'Time (ms)', 'Used for'],
                    report.tv.ports.map(p => [
                        p.port,
                        p.state + (p.code && p.state !== 'closed' ? ` (${p.code})` : ''),
                        p.ms,
                        TV_PORTS.find(t => t.port === p.port)?.use,
                    ]),
                ),
                '',
            );
        }
    }

    push('## Network', '');
    push(
        table(
            ['Interface', 'Address', 'Netmask', 'Used to reach the TV'],
            report.network.interfaces.map(i => [
                i.name,
                i.address,
                i.netmask,
                report.network.localAddress === i.address ? 'yes' : '',
            ]),
        ),
        '',
    );
    push(
        `How the TV was found: ${report.discovery.chosenBy ?? '-'}. UPnP answers: ${report.discovery.ssdp.length} (from ${new Set(report.discovery.ssdp.map(r => r.ip)).size} devices). Candidates: ${report.discovery.candidates.map(c => `${c.ip} ${c.model ?? ''} [${c.source}]`).join(', ') || 'none'}.`,
        '',
    );

    if (report.tv.apps.length) {
        push('## App tests', '');
        push(json(report.tv.apps), '');
    }
    if (report.tv.upnp) {
        push('## UPnP volume', '');
        push(json(report.tv.upnp), '');
    }
    if (report.tv.wake.length) {
        push('## Wake-on-LAN attempts', '');
        push(
            table(
                ['Method', 'Sent', 'TV answered after'],
                report.tv.wake.map(w => [
                    w.method,
                    w.sent ? 'yes' : `no ${w.error ?? ''}`,
                    w.cameOnAfterSeconds !== undefined ? `${w.cameOnAfterSeconds} s` : 'no answer',
                ]),
            ),
            '',
        );
    }

    push('## Raw data', '');
    if (report.tv.installedApps) {
        push(
            details(
                `Installed apps reported by the TV (${report.tv.installedApps.length})`,
                table(
                    ['Name', 'App id'],
                    report.tv.installedApps.map(a => [a.name, a.appId]),
                ),
            ),
            '',
        );
    }
    if (report.tv.apiV2) {
        push(details('http://TV:8001/api/v2/', json(report.tv.apiV2)), '');
    }
    if (report.tv.ms10) {
        push(details('http://TV:8001/ms/1.0/', json(report.tv.ms10)), '');
    }
    if (report.tv.descriptions.length) {
        push(details('UPnP device descriptions', json(report.tv.descriptions)), '');
    }
    const ssdpFromTv = report.discovery.ssdp.filter(r => r.ip === report.tv.ip);
    if (ssdpFromTv.length) {
        push(details('UPnP answers from the TV', json(ssdpFromTv)), '');
    }
    push(details(`Log (${log.lines.length} lines)`, ['```text', ...log.redactedLines(), '```'].join('\n')), '');

    // Last safety net: tokens and keys must never end up in the file.
    return log.redact(lines.join('\n'), false);
}

export function reportFileName(date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `samsung-tv-report-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.md`;
}

/** Where the report goes: --out, else the Desktop (easy to find), else the current folder. */
export function reportDirectory(outOption?: string): string {
    if (outOption) {
        return path.resolve(outOption);
    }
    // Windows often moves the Desktop into OneDrive.
    for (const desktop of [path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'OneDrive', 'Desktop')]) {
        if (fs.existsSync(desktop)) {
            return desktop;
        }
    }
    return process.cwd();
}

export function writeReport(content: string, outOption?: string): string {
    const name = reportFileName();
    const candidates = [reportDirectory(outOption), process.cwd(), os.tmpdir()];
    let lastError: unknown;
    for (const dir of candidates) {
        try {
            fs.mkdirSync(dir, {recursive: true});
            const file = path.join(dir, name);
            fs.writeFileSync(file, content, 'utf8');
            return file;
        } catch (err) {
            lastError = err;
        }
    }
    throw lastError;
}
