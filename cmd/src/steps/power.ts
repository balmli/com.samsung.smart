import {DeviceSettings} from '../../../lib/types';
import type {Context} from '../context';
import {TOTAL_STEPS} from '../context';
import {errorText, withTimeout} from '../log';
import {addCheck, WakeAttempt} from '../model';
import {broadcastAddress, inSameSubnet, isLinkLocal, normalizeMac, wakeOnLan} from '../network';
import {ask, confirm, countdown, observe, out, sleep, waitForEnter} from '../ui';

/** Whether the TV looks on, using the same checks as the app's power state polling. */
async function isTvOn(ctx: Context): Promise<boolean> {
    const {client, driver} = ctx.clients!;
    try {
        if (driver === 'Samsung') {
            return await client.apiActive(1500);
        }
        return await client.pingPort(undefined, undefined, 1500);
    } catch {
        return false;
    }
}

async function waitFor(ctx: Context, wantOn: boolean, seconds: number, onTick?: (elapsed: number) => Promise<void>) {
    const start = Date.now();
    while ((Date.now() - start) / 1000 < seconds) {
        const elapsed = Math.round((Date.now() - start) / 1000);
        if (onTick) {
            await onTick(elapsed);
        }
        if ((await isTvOn(ctx)) === wantOn) {
            return Math.round((Date.now() - start) / 1000);
        }
        await sleep(2000);
    }
    return undefined;
}

async function pickMac(ctx: Context): Promise<string | undefined> {
    const {report, options} = ctx;
    const fromOption = normalizeMac(options.mac);
    if (options.mac && !fromOption) {
        out.warn(`The MAC address "${options.mac}" from the command line is not valid and is ignored.`);
    }
    const mac = fromOption ?? report.tv.macFromArp ?? report.tv.macFromTv;
    if (mac) {
        return mac;
    }
    out.warn('The MAC address of the TV was not found, and Wake-on-LAN needs it.');
    out.text('  You find it on the TV under Settings > Support > About This TV (or Network Status).');
    for (;;) {
        const answer = await ask('Type the MAC address (like 8c:79:f5:12:34:56), or press Enter to skip Wake-on-LAN:');
        if (!answer) {
            return undefined;
        }
        const typed = normalizeMac(answer);
        if (typed) {
            return typed;
        }
        out.text('  That does not look like a MAC address.');
    }
}

/** Step 9: turn the TV off like Homey does, then wake it with Wake-on-LAN. */
export async function testPower(ctx: Context, connected: boolean) {
    out.step(9, TOTAL_STEPS, 'Turn off, and turn on with Wake-on-LAN');
    const {report} = ctx;
    if (ctx.options.skipPower) {
        out.skip('Skipped (--skip-power).');
        addCheck(report, {
            id: 'wol',
            title: 'Turn on (Wake-on-LAN)',
            status: 'skip',
            summary: 'Skipped (--skip-power).',
        });
        return;
    }
    out.text('  This turns the TV off and then on again, the same way Homey does. It takes about 2 minutes.');
    if (!(await confirm('Run the power test now?'))) {
        out.skip('Skipped by the user.');
        addCheck(report, {id: 'wol', title: 'Turn on (Wake-on-LAN)', status: 'skip', summary: 'Skipped by the user.'});
        return;
    }

    const mac = await pickMac(ctx);
    report.tv.macUsed = mac;
    const {config} = ctx.clients!;
    if (mac) {
        config.setSetting(DeviceSettings.mac_address, mac);
    }

    // Turn off
    if (connected) {
        out.instruction('Watch the TV. It will now be turned off.');
        await waitForEnter('Press Enter to turn the TV off...');
        try {
            await withTimeout(ctx.clients!.client.turnOff(), 20000, 'Turning the TV off');
        } catch (err) {
            out.warn(`Turning off failed: ${errorText(err)}`);
            addCheck(report, {
                id: 'poweroff',
                title: 'Turn off',
                status: 'fail',
                summary: `Turning off failed: ${errorText(err)}`,
            });
        }
    } else {
        out.instruction('Turn the TV off with its remote.');
        await waitForEnter('Press Enter when the TV is off...');
    }
    const offAfter = await waitFor(ctx, false, 30);
    const offSeen = await observe('Is the TV off now (black screen)?');
    if (connected && !report.checks.some(c => c.id === 'poweroff')) {
        const networkSays =
            offAfter !== undefined
                ? `the TV reported off after ${offAfter} s`
                : 'the TV still answered as on after 30 s';
        addCheck(report, {
            id: 'poweroff',
            title: 'Turn off',
            status: offSeen === 'yes' ? 'pass' : offSeen === 'no' ? 'fail' : 'warn',
            summary: `Power off sent; ${networkSays}; user saw it off: ${offSeen}.`,
        });
    }
    if (offSeen === 'no') {
        out.instruction('Turn the TV off with its remote, so that Wake-on-LAN can be tested.');
        await waitForEnter('Press Enter when the TV is off...');
    }

    if (!mac) {
        out.skip('Wake-on-LAN skipped: no MAC address.');
        addCheck(report, {
            id: 'wol',
            title: 'Turn on (Wake-on-LAN)',
            status: 'skip',
            summary: 'Not tested: no MAC address for the TV.',
        });
        return;
    }

    // Many TVs ignore Wake-on-LAN for a short while after turning off.
    await countdown(15, 'Waiting for the TV to settle in standby');

    // Attempt 1: exactly what the app does (client.wake(): broadcast to 255.255.255.255 port 9), retried like the app does.
    out.progress(`Sending Wake-on-LAN to ${mac}, the same way Homey does...`);
    const appWay: WakeAttempt = {method: 'Like Homey: broadcast to 255.255.255.255, port 9', sent: false};
    report.tv.wake.push(appWay);
    const sendAppWake = async () => {
        try {
            await withTimeout(ctx.clients!.client.wake(), 10000, 'Sending Wake-on-LAN');
            appWay.sent = true;
        } catch (err) {
            appWay.error = errorText(err);
        }
    };
    let lastSent = -100;
    appWay.cameOnAfterSeconds = await waitFor(ctx, true, 40, async elapsed => {
        if (elapsed - lastSent >= 8) {
            lastSent = elapsed;
            await sendAppWake();
        }
    });

    // Attempt 2: broadcast on the TV's own subnet and straight to the TV, on ports 9 and 7.
    if (appWay.cameOnAfterSeconds === undefined) {
        out.progress('No answer yet. Trying other ways of sending Wake-on-LAN...');
        const ip = report.tv.ip!;
        const targets = report.network.interfaces
            .filter(i => !isLinkLocal(i.address) && inSameSubnet(ip, i))
            .map(i => broadcastAddress(i));
        targets.push(ip);
        const other: WakeAttempt = {
            method: `Broadcast to ${[...new Set(targets)].join(', ')}, ports 9 and 7`,
            sent: false,
        };
        report.tv.wake.push(other);
        const sendOther = async () => {
            for (const address of new Set(targets)) {
                for (const port of [9, 7]) {
                    try {
                        await wakeOnLan(mac, address, port);
                        other.sent = true;
                    } catch (err) {
                        other.error = errorText(err);
                    }
                }
            }
        };
        lastSent = -100;
        other.cameOnAfterSeconds = await waitFor(ctx, true, 40, async elapsed => {
            if (elapsed - lastSent >= 8) {
                lastSent = elapsed;
                await sendOther();
            }
        });
    }

    const networkOn = report.tv.wake.find(w => w.cameOnAfterSeconds !== undefined);
    if (networkOn) {
        out.pass(`The TV answered again after ${networkOn.cameOnAfterSeconds} s (${networkOn.method}).`);
    }
    const seen = await observe('Did the TV turn on (picture on the screen)?');
    const status = seen === 'yes' ? 'pass' : seen === 'no' ? 'fail' : networkOn ? 'warn' : 'fail';
    const summary =
        seen === 'yes'
            ? `The TV turned on with Wake-on-LAN (${networkOn?.method ?? 'the user saw it turn on'}).`
            : networkOn
              ? `The TV's network woke up (${networkOn.method}), but the user saw ${seen === 'no' ? 'no picture' : 'nothing for sure'}.`
              : 'The TV did not turn on with Wake-on-LAN.';
    (status === 'pass' ? out.pass : out.fail)(summary);
    addCheck(report, {
        id: 'wol',
        title: 'Turn on (Wake-on-LAN)',
        status,
        summary,
        details: report.tv.wake.map(
            w =>
                `${w.method}: ${w.sent ? 'sent' : 'not sent'}${w.error ? ` (${w.error})` : ''}, ${w.cameOnAfterSeconds !== undefined ? `TV answered after ${w.cameOnAfterSeconds} s` : 'no answer'}`,
        ),
    });
    if (seen !== 'yes') {
        out.instruction('You can turn the TV on with its remote now.');
    }
}
