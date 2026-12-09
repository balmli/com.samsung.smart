import {appCodes} from '../../../lib/apps';
import {DeviceSettings} from '../../../lib/types';
import {legacyComputerMac, translate, TV_ANSWER_TIMEOUT_MS} from '../clients';
import type {Context} from '../context';
import {TOTAL_STEPS} from '../context';
import {errorText, TimeoutError, withTimeout} from '../log';
import {addCheck, AppLaunchResult, CheckStatus} from '../model';
import {parseJson} from '../network';
import {ask, confirm, observe, Observation, out, sleep, waitForEnter} from '../ui';

const ST_RENDERINGCONTROL = 'urn:schemas-upnp-org:service:RenderingControl:1';

/** Resolves with the matching log line as soon as the TV answers with one of the events. */
function watchLog(ctx: Context, pattern: RegExp) {
    let seen: string | undefined;
    let stop = () => {};
    const promise = new Promise<never>((_, reject) => {
        stop = ctx.log.subscribe(line => {
            if (!seen && pattern.test(line)) {
                seen = line.match(pattern)![0];
                reject(new Error(`The TV answered ${seen}`));
            }
        });
    });
    promise.catch(() => {});
    return {promise, seen: () => seen, stop: () => stop()};
}

function observationStatus(o: Observation): CheckStatus {
    return o === 'yes' ? 'pass' : o === 'no' ? 'fail' : 'warn';
}

/** True for the Samsung client's own pairing and connect timeouts, which end the wait like the CLI's limit. */
function isClientTimeout(err: unknown): boolean {
    const text = err instanceof Error ? err.message : String(err);
    return text === 'pairing timed out' || text === translate('errors.conn.connection_timedout');
}

export function describeConnectError(err: unknown, unauthorized?: string): string {
    if (unauthorized?.includes('unauthorized')) {
        return 'The TV refused the connection. Deny was chosen on the TV, or the TV blocks new devices.';
    }
    if (unauthorized?.includes('timeOut')) {
        return 'Nobody answered the question on the TV in time.';
    }
    if (err instanceof TimeoutError || isClientTimeout(err)) {
        return `${errorText(err)}. The question on the TV was not answered, or the TV never showed it.`;
    }
    return errorText(err);
}

async function fetchInstalledApps(ctx: Context, timeout = 6000): Promise<{appId: string; name: string}[] | undefined> {
    const client = ctx.clients!.client;
    const socket = client.socket;
    if (!socket) {
        return undefined;
    }
    return new Promise(resolve => {
        const handler = (message: any) => {
            const data = parseJson(Buffer.isBuffer(message) ? message.toString() : String(message));
            if (data?.event === 'ed.installedApp.get') {
                clearTimeout(timer);
                socket.off('message', handler);
                const apps = Array.isArray(data.data?.data) ? data.data.data : [];
                resolve(apps.map((a: any) => ({appId: String(a.appId), name: String(a.name)})));
            }
        };
        const timer = setTimeout(() => {
            socket.off('message', handler);
            resolve(undefined);
        }, timeout);
        socket.on('message', handler);
        client.getListOfApps().catch(() => {
            clearTimeout(timer);
            socket.off('message', handler);
            resolve(undefined);
        });
    });
}

async function connectSamsung(ctx: Context): Promise<boolean> {
    const {report} = ctx;
    const {client, config} = ctx.clients!;
    const device = report.tv.apiV2.device;
    const tokenAuth = device.TokenAuthSupport === 'true';
    config.setSetting(DeviceSettings.tokenAuthSupport, tokenAuth);
    config.setSetting(DeviceSettings.frameTVSupport, device.FrameTVSupport === 'true');
    config.setSetting(DeviceSettings.modelName, device.modelName);

    out.instruction('Look at the TV now. It may ask if you want to allow "homey" to connect.');
    out.instruction(`Choose "Allow" with the TV remote. You have ${TV_ANSWER_TIMEOUT_MS / 1000} seconds.`);
    out.text('       (Homey uses the same name, so allowing it here also helps Homey later.)');
    await waitForEnter('Press Enter to connect, then look at the TV...');

    const details: string[] = [`Secure connection (port 8002): ${tokenAuth ? 'yes' : 'no (port 8001)'}`];
    if (tokenAuth) {
        const watch = watchLog(ctx, /ms\.channel\.(unauthorized|timeOut)/);
        try {
            const token = await withTimeout(
                Promise.race([client.pair(), watch.promise]),
                TV_ANSWER_TIMEOUT_MS,
                'Waiting for "Allow" on the TV',
            );
            await config.setSetting(DeviceSettings.token, token);
            details.push('Pairing: the TV gave a token (allowed).');
            out.pass('The TV allowed the connection.');
        } catch (err) {
            const text = describeConnectError(err, watch.seen());
            out.fail(`Pairing failed: ${text}`);
            addCheck(report, {
                id: 'pair',
                title: 'Connect and pair',
                status: 'fail',
                summary: `Pairing failed: ${text}`,
                details,
            });
            ctx.clients!.reset();
            return false;
        } finally {
            watch.stop();
        }
    }

    const watch = watchLog(ctx, /ms\.channel\.(unauthorized|timeOut)/);
    try {
        await withTimeout(
            Promise.race([ctx.clients!.client._connection(), watch.promise]),
            TV_ANSWER_TIMEOUT_MS,
            'Connecting to the TV',
        );
    } catch (err) {
        const text = describeConnectError(err, watch.seen());
        out.fail(`Connection failed: ${text}`);
        addCheck(report, {
            id: 'pair',
            title: 'Connect and pair',
            status: 'fail',
            summary: `Connection failed: ${text}`,
            details,
        });
        ctx.clients!.reset();
        return false;
    } finally {
        watch.stop();
    }
    out.pass('Connected to the TV remote control.');

    report.tv.installedApps = await fetchInstalledApps(ctx);
    if (report.tv.installedApps) {
        details.push(`Installed apps reported by the TV: ${report.tv.installedApps.length}`);
        out.detail('Installed apps reported by the TV', report.tv.installedApps.length);
    } else {
        details.push('The TV did not send its list of installed apps.');
    }
    addCheck(report, {
        id: 'pair',
        title: 'Connect and pair',
        status: 'pass',
        summary: 'Connected and allowed by the TV.',
        details,
    });
    return true;
}

async function connectEncrypted(ctx: Context): Promise<boolean> {
    const {report} = ctx;
    const {client, config} = ctx.clients!;
    const ms10 = report.tv.ms10;
    if (!ms10) {
        const summary = 'The TV did not answer http://TV:8001/ms/1.0/, which encrypted pairing needs.';
        out.fail(summary);
        addCheck(report, {id: 'pair', title: 'Connect and pair', status: 'fail', summary});
        return false;
    }
    config.setSetting(DeviceSettings.modelName, report.tv.detection!.modelName);
    config.setSetting(DeviceSettings.modelClass, report.tv.detection!.modelClass);
    config.setSetting(DeviceSettings.duid, client.getDuidFromInfo(ms10));

    out.instruction('A PIN code will now be shown on the TV. Keep the TV remote ready.');
    await waitForEnter('Press Enter to show the PIN code on the TV...');
    try {
        await withTimeout(client.showPinPage(), 15000, 'Showing the PIN code on the TV');
        await withTimeout(client.startPairing(), 15000, 'Starting pairing');
        const pin = await ask('Type the PIN code shown on the TV, then press Enter:');
        const requestId = await withTimeout(client.confirmPin(pin), 15000, 'Checking the PIN code');
        const identity: any = await withTimeout(client.acknowledgeRequestId(requestId), 15000, 'Finishing pairing');
        await config.setSetting(DeviceSettings.identitySessionId, identity.sessionId);
        await config.setSetting(DeviceSettings.identityAesKey, identity.aesKey);
        out.pass('Paired with the PIN code.');
    } catch (err) {
        const text = describeConnectError(err);
        out.fail(`Pairing failed: ${text}`);
        addCheck(report, {
            id: 'pair',
            title: 'Connect and pair',
            status: 'fail',
            summary: `PIN pairing failed: ${text}`,
        });
        return false;
    } finally {
        await withTimeout(client.hidePinPage(), 10000, 'Hiding the PIN code').catch(() => {});
    }

    try {
        await withTimeout(client._connection(), 20000, 'Connecting to the TV');
    } catch (err) {
        const text = describeConnectError(err);
        out.fail(`Connection failed after pairing: ${text}`);
        addCheck(report, {
            id: 'pair',
            title: 'Connect and pair',
            status: 'fail',
            summary: `Paired, but connecting failed: ${text}`,
        });
        ctx.clients!.reset();
        return false;
    }
    out.pass('Connected to the TV remote control.');
    addCheck(report, {
        id: 'pair',
        title: 'Connect and pair',
        status: 'pass',
        summary: 'Paired with PIN code and connected.',
    });
    return true;
}

async function connectLegacy(ctx: Context): Promise<boolean> {
    const {report} = ctx;
    const {client, config} = ctx.clients!;
    config.setSetting(
        DeviceSettings.mac_address_homey,
        legacyComputerMac(report.network.interfaces, report.network.localAddress),
    );
    out.instruction('The TV may ask you to allow a new remote control called "homey". If it does, choose "Allow".');
    await waitForEnter('Press Enter to send a first command (volume up), then look at the TV...');
    try {
        await withTimeout(client.sendKey('KEY_VOLUP'), 15000, 'Sending a key');
    } catch (err) {
        const text = errorText(err);
        out.fail(`Could not connect to port 55000: ${text}`);
        addCheck(report, {
            id: 'pair',
            title: 'Connect and pair',
            status: 'fail',
            summary: `Connecting on port 55000 failed: ${text}`,
        });
        return false;
    }
    await waitForEnter('If the TV asked to allow "homey", choose Allow now. Press Enter to continue...');
    addCheck(report, {
        id: 'pair',
        title: 'Connect and pair',
        status: 'info',
        summary: 'Connected on port 55000. Older TVs do not confirm pairing; the next step shows if keys work.',
    });
    return true;
}

/** Step 5: connect to the TV the way the chosen driver does, including pairing on the TV. */
export async function connectAndPair(ctx: Context): Promise<boolean> {
    out.step(5, TOTAL_STEPS, 'Connect and pair with the TV');
    switch (ctx.clients!.driver) {
        case 'Samsung':
            return connectSamsung(ctx);
        case 'SamsungEncrypted':
            return connectEncrypted(ctx);
        case 'SamsungLegacy':
            return connectLegacy(ctx);
    }
}

/** Step 6: send remote control keys and ask the user what happened on the TV. */
export async function testKeys(ctx: Context, connected: boolean) {
    out.step(6, TOTAL_STEPS, 'Remote control keys (volume up/down, mute)');
    const {report} = ctx;
    if (!connected) {
        out.skip('Skipped, because the connection to the TV failed.');
        addCheck(report, {
            id: 'keys',
            title: 'Volume up/down keys',
            status: 'skip',
            summary: 'Not tested: no connection.',
        });
        return;
    }
    out.instruction('Watch the TV. The volume will go up one step and then down again.');
    await waitForEnter('Press Enter to start...');
    const client = () => ctx.clients!.client;
    try {
        await withTimeout(client().sendKey('KEY_VOLUP'), 15000, 'Sending volume up');
        await sleep(1500);
        await withTimeout(client().sendKey('KEY_VOLDOWN'), 15000, 'Sending volume down');
    } catch (err) {
        const text = errorText(err);
        out.fail(`Sending keys failed: ${text}`);
        addCheck(report, {
            id: 'keys',
            title: 'Volume up/down keys',
            status: 'fail',
            summary: `Sending keys failed: ${text}`,
        });
        ctx.clients!.reset();
        return;
    }
    const seen = await observe('Did you see the volume go up and then down on the TV?');
    addCheck(report, {
        id: 'keys',
        title: 'Volume up/down keys',
        status: observationStatus(seen),
        summary:
            seen === 'yes'
                ? 'Keys were sent and the user saw the volume change.'
                : seen === 'no'
                  ? 'Keys were sent without errors, but the user saw no change on the TV.'
                  : 'Keys were sent without errors; the user was not sure what happened.',
    });

    if (await confirm('Also test mute? The sound is muted for 3 seconds.')) {
        try {
            await withTimeout(client().sendKey('KEY_MUTE'), 15000, 'Sending mute');
            await sleep(3000);
            await withTimeout(client().sendKey('KEY_MUTE'), 15000, 'Sending unmute');
            const muted = await observe('Was the sound muted and then turned on again?');
            addCheck(report, {
                id: 'mute',
                title: 'Mute key',
                status: observationStatus(muted),
                summary: `Mute key sent twice; user answer: ${muted}.`,
            });
        } catch (err) {
            addCheck(report, {
                id: 'mute',
                title: 'Mute key',
                status: 'fail',
                summary: `Sending mute failed: ${errorText(err)}`,
            });
        }
    }
}

/** Step 7: volume level over UPnP, which the app uses for the "Set volume" slider. */
export async function testUpnpVolume(ctx: Context) {
    out.step(7, TOTAL_STEPS, 'Volume level (UPnP), used for the volume slider in Homey');
    const {report} = ctx;
    const upnp: any = ctx.clients!.upnp();
    const advertised = report.tv.descriptions.some(d => d.services.includes(ST_RENDERINGCONTROL));
    const waitForService = async (ms: number) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
            if (upnp._services.get(ST_RENDERINGCONTROL)?.controlURL) {
                return true;
            }
            await sleep(250);
        }
        return false;
    };
    try {
        out.progress('Looking for UPnP volume control on the TV...');
        upnp.search();
        let found = await waitForService(6000);
        if (!found) {
            upnp._lastSearch = undefined;
            upnp.search();
            found = await waitForService(6000);
        }
        if (!found) {
            report.tv.upnp = {found: false};
            const summary = advertised
                ? 'The TV lists UPnP volume control, but the app could not use it.'
                : 'The TV does not offer UPnP volume control, so the volume slider is not available in Homey. Volume up/down and mute use keys instead.';
            (advertised ? out.fail : out.warn)(summary);
            addCheck(report, {
                id: 'volume',
                title: 'Volume level (UPnP)',
                status: advertised ? 'fail' : 'warn',
                summary,
            });
            return;
        }
        const volume = await upnp.getVolume();
        const mute = await upnp.getMute();
        report.tv.upnp = {found: true, volume, mute};
        if (volume === undefined) {
            const summary = 'UPnP volume control was found, but reading the volume failed.';
            out.fail(summary);
            addCheck(report, {id: 'volume', title: 'Volume level (UPnP)', status: 'fail', summary});
            return;
        }
        out.detail('Current volume', volume);
        out.detail('Muted', mute);
        const target = volume < 100 ? volume + 1 : volume - 1;
        await upnp.setVolume(target);
        await sleep(1000);
        const after = await upnp.getVolume();
        await upnp.setVolume(volume);
        report.tv.upnp.setWorked = after === target;
        if (after === target) {
            out.pass(`Volume can be read and set (changed ${volume} -> ${target} and back).`);
            addCheck(report, {
                id: 'volume',
                title: 'Volume level (UPnP)',
                status: 'pass',
                summary: `Volume read (${volume}) and set (${target}) over UPnP.`,
            });
        } else {
            const summary = `Volume can be read (${volume}), but setting it to ${target} did not work (read back ${after}).`;
            out.fail(summary);
            addCheck(report, {id: 'volume', title: 'Volume level (UPnP)', status: 'fail', summary});
        }
    } catch (err) {
        const summary = `UPnP volume test failed: ${errorText(err)}`;
        out.fail(summary);
        addCheck(report, {id: 'volume', title: 'Volume level (UPnP)', status: 'fail', summary});
    } finally {
        // Do not stop the SSDP client here: node-ssdp-lite stops itself on process exit, and stopping it twice
        // throws inside the exit handler, which kept the process from exiting.
    }
}

const TEST_APPS = [
    {name: 'Netflix', id: 'Netflix', check: 'netflix' as const},
    {name: 'YouTube', id: 'YouTube', check: 'youtube' as const},
];

function catalogAppId(id: string): string | undefined {
    return appCodes.find(a => a.dialId === id || a.appId === id)?.appId || undefined;
}

function findInstalled(ctx: Context, name: string) {
    const apps = ctx.report.tv.installedApps ?? [];
    return (
        apps.find(a => a.name.toLowerCase() === name.toLowerCase()) ??
        apps.find(a => a.name.toLowerCase().startsWith(name.toLowerCase()))
    );
}

/** Step 8: apps are opened over HTTP (DIAL and the REST API), so this works even if pairing failed. */
export async function testApps(ctx: Context, connected: boolean) {
    out.step(8, TOTAL_STEPS, 'Opening apps (Netflix, YouTube)');
    const {report} = ctx;
    const driver = ctx.clients!.driver;
    const skip = (summary: string) => {
        out.skip(summary);
        addCheck(report, {id: 'apps', title: 'Opening apps', status: 'skip', summary});
    };
    if (ctx.options.skipApps) {
        return skip('Skipped (--skip-apps).');
    }
    if (driver === 'SamsungLegacy' || (driver === 'SamsungEncrypted' && report.tv.detection?.modelClass !== 'tizen')) {
        return skip('This TV model does not support opening apps from Homey.');
    }
    if (!(await confirm('Test opening Netflix and YouTube on the TV? Each app is opened and then closed.'))) {
        return skip('Skipped by the user.');
    }

    for (const app of TEST_APPS) {
        const client = () => ctx.clients!.client;
        const result: AppLaunchResult = {name: app.name};
        report.tv.apps.push(result);
        const installed = findInstalled(ctx, app.name);
        if (installed) {
            result.installedAs = installed;
        }
        out.instruction(`Watch the TV. ${app.name} will now be opened.`);
        await waitForEnter('Press Enter to start...');

        try {
            await withTimeout(client().launchApp({id: app.id}), 20000, `Opening ${app.name}`);
            result.launch = {ok: true};
        } catch (err) {
            result.launch = {ok: false, error: errorText(err)};
            out.warn(`Opening ${app.name} failed: ${result.launch.error}`);
        }
        let opened = result.launch.ok;
        let appRef: any = {id: app.id};
        if (!opened && installed) {
            // The TV may know the app under another id than the app's built-in list.
            appRef = {name: installed.name, appId: installed.appId, dialId: ''};
            try {
                await withTimeout(client().launchApp(appRef), 20000, `Opening ${app.name} by its installed id`);
                result.retryWithInstalledId = {ok: true};
                opened = true;
            } catch (err) {
                result.retryWithInstalledId = {ok: false, error: errorText(err)};
            }
        }
        if (!opened && connected && ctx.clients!.driver === 'Samsung') {
            // Newer TVs refuse DIAL for some apps (403) and answer the REST API with a broken response.
            // Try the remote control connection instead, which the TV's own apps use (ed.apps.launch).
            const appId = installed?.appId ?? catalogAppId(app.id);
            if (appId) {
                try {
                    await withTimeout(
                        client().connectAndSend({
                            method: 'ms.channel.emit',
                            params: {event: 'ed.apps.launch', to: 'host', data: {appId, action_type: 'DEEP_LINK'}},
                        }),
                        15000,
                        `Opening ${app.name} over the remote control connection`,
                    );
                    result.remoteLaunch = {ok: true, appId};
                    opened = true;
                    appRef = {name: app.name, appId, dialId: ''};
                } catch (err) {
                    result.remoteLaunch = {ok: false, appId, error: errorText(err)};
                }
            }
        }

        let seen: Observation = 'no';
        if (opened) {
            await sleep(3000);
            seen = await observe(`Did ${app.name} open on the TV?`);
            result.seenOnTv = seen;
            try {
                result.running = await withTimeout(client().isAppRunning(appRef), 10000, 'Checking if the app runs');
            } catch (err) {
                result.running = errorText(err);
            }
            try {
                await withTimeout(client().closeApp(appRef), 10000, `Closing ${app.name}`);
                result.closed = {ok: true};
                out.progress(`${app.name} closed.`);
            } catch (err) {
                result.closed = {ok: false, error: errorText(err)};
                out.instruction(`Could not close ${app.name} from here. Close it with the TV remote (Home or Back).`);
                await waitForEnter('Press Enter when the app is closed...');
            }
        }

        const status: CheckStatus = !opened
            ? 'fail'
            : result.remoteLaunch?.ok && seen === 'yes'
              ? 'warn'
              : observationStatus(seen);
        const how = result.launch.ok
            ? 'the way Homey does'
            : result.retryWithInstalledId?.ok
              ? `with the id the TV reports (${installed?.appId})`
              : `only over the remote control connection (ed.apps.launch, app id ${result.remoteLaunch?.appId}), not the way Homey does (${result.launch.error})`;
        const summary = !opened
            ? `Could not open ${app.name}: ${result.launch.error}${installed ? '' : ` (${app.name} was not in the TV's list of installed apps)`}`
            : `Opened ${how}; user saw it on the TV: ${seen}.`;
        (status === 'pass' ? out.pass : status === 'warn' ? out.warn : out.fail)(summary);
        addCheck(report, {id: app.check, title: `Open ${app.name}`, status, summary});
    }
}
