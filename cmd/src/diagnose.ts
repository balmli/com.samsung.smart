import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';

import {buildAdvice} from './advice';
import type {Context, Options} from './context';
import {CaptureLog, errorText} from './log';
import {newReport, Report} from './model';
import {renderReport, writeReport} from './report';
import {checkComputer, checkPorts, findTv, readTvDetails} from './steps/discover';
import {connectAndPair, testApps, testKeys, testUpnpVolume} from './steps/control';
import {testPower} from './steps/power';
import {closeUi, confirm, out, paint, setInterruptHandler, waitForEnter} from './ui';
import {VERSION} from './version';

function computerInfo(): Report['computer'] {
    const names: Record<string, string> = {win32: 'Windows', darwin: 'macOS', linux: 'Linux'};
    return {
        os: names[os.platform()] ?? os.platform(),
        osVersion: os.release(),
        arch: os.arch(),
        node: process.version,
    };
}

function optionsForReport(options: Options): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    if (options.ip) result.ip = options.ip;
    if (options.mac) result.mac = options.mac;
    if (options.skipPower) result.skipPower = true;
    if (options.skipApps) result.skipApps = true;
    return result;
}

function saveReport(ctx: Context): string | undefined {
    ctx.report.finishedAt = new Date();
    try {
        return writeReport(renderReport(ctx.report, ctx.log), ctx.options.out);
    } catch (err) {
        out.fail(`Could not save the report: ${errorText(err)}`);
        return undefined;
    }
}

function revealFile(file: string) {
    const platform = os.platform();
    if (platform === 'win32') {
        execFile('explorer.exe', [`/select,${file}`], () => {});
    } else if (platform === 'darwin') {
        execFile('open', ['-R', file], () => {});
    } else {
        execFile('xdg-open', [path.dirname(file)], () => {});
    }
}

function printSummary(ctx: Context) {
    out.text();
    out.text(paint(['bold', 'cyan'], '=== Results ==='));
    for (const c of ctx.report.checks) {
        const print = {pass: out.pass, fail: out.fail, warn: out.warn, skip: out.skip, info: out.info}[c.status];
        print(`${c.title}: ${c.summary}`);
    }
    out.text();
    out.text(paint(['bold', 'cyan'], '=== What to do next ==='));
    for (const a of buildAdvice(ctx.report)) {
        const prefix =
            a.level === 'action'
                ? paint(['bold', 'yellow'], ' -> ')
                : a.level === 'ok'
                  ? paint('green', ' ok ')
                  : paint('cyan', '  i ');
        out.text(`${prefix} ${a.text}`);
    }
}

export async function runDiagnostics(options: Options): Promise<number> {
    const log = new CaptureLog(options.verbose);
    const ctx: Context = {
        report: newReport(VERSION, computerInfo(), optionsForReport(options)),
        log,
        options,
    };

    // Never lose the results: save what we have if the user presses Ctrl+C.
    let saving = false;
    setInterruptHandler(() => {
        if (saving) {
            process.exit(130);
        }
        saving = true;
        out.text();
        out.warn('Stopped. Saving the report with the results so far...');
        ctx.report.stoppedEarly = true;
        const file = saveReport(ctx);
        if (file) {
            out.info(`Report saved: ${file}`);
        }
        process.exit(130);
    });
    // Background errors in network libraries must not stop the test; they go into the report log.
    process.on('uncaughtException', err => log.write('error', ['Unexpected error:', err?.stack ?? err]));
    process.on('unhandledRejection', err => log.write('error', ['Unhandled rejection:', err]));

    out.banner(`Samsung TV diagnostics ${VERSION}`, [
        'This tool tests your Samsung TV the same way the Samsung SmartTV app for Homey does.',
        'Sit in front of the TV with the TV remote. Some tests ask you to approve things on the TV,',
        'or to tell what you saw on the screen. It takes about 5 minutes.',
        'At the end, a report file is saved that you can share with the app developer.',
        'Press Ctrl+C at any time to stop; the report is still saved.',
    ]);
    await waitForEnter('Press Enter to start...');

    try {
        if (
            (await checkComputer(ctx)) &&
            (await findTv(ctx)) &&
            (await checkPorts(ctx)) &&
            (await readTvDetails(ctx))
        ) {
            const connected = await connectAndPair(ctx);
            await testKeys(ctx, connected);
            await testUpnpVolume(ctx);
            await testApps(ctx, connected);
            await testPower(ctx, connected);
        }
    } catch (err: any) {
        ctx.report.fatalError = errorText(err);
        log.write('error', ['Diagnostics stopped by an error:', err?.stack ?? err]);
        out.fail(`The test stopped because of an error: ${errorText(err)}`);
    }

    printSummary(ctx);
    const file = saveReport(ctx);
    out.text();
    if (file) {
        out.text(paint(['bold', 'green'], `Report saved: ${file}`));
        out.text('Send this file to the developer (Homey Community forum or GitHub issue), as asked.');
        if (process.stdin.isTTY && (await confirm('Open the folder with the report now?'))) {
            revealFile(file);
        }
    }
    closeUi();
    return ctx.report.checks.some(c => c.status === 'fail') ? 1 : 0;
}
