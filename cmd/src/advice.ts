import {DRIVER_NAMES, getCheck, Report} from './model';

export type AdviceLevel = 'action' | 'info' | 'ok';

export interface Advice {
    level: AdviceLevel;
    text: string;
}

export const ISSUES_URL = 'https://github.com/balmli/com.samsung.smart/issues';

const DEVICE_CONNECTION_MANAGER =
    'On the TV, open Settings > General > External Device Manager > Device Connection Manager. ' +
    'Set "Access Notification" to "First Time Only", and under "Device List" allow "homey" (or delete it, so the TV asks again). ' +
    'Menu names differ a little between models.';

const POWER_ON_WITH_MOBILE =
    'On the TV, turn on Settings > General > Network > Expert Settings > "Power On with Mobile" ' +
    '(called "IP Remote" or "Wake on LAN" on some models).';

/** What the user (and the developer) should do next, based on the results. */
export function buildAdvice(report: Report): Advice[] {
    const advice: Advice[] = [];
    const add = (level: AdviceLevel, text: string) => advice.push({level, text});
    const status = (id: Parameters<typeof getCheck>[1]) => getCheck(report, id)?.status;
    const device = report.tv.apiV2?.device;

    if (status('network') === 'fail') {
        add(
            'action',
            'Connect this computer to the same network (Wi-Fi or cable) as the TV and Homey, and run the test again.',
        );
        return withShare(advice);
    }

    if (status('find') === 'fail' || status('ports') === 'fail') {
        add('action', 'Make sure the TV is turned on (picture on the screen) and run the test again.');
        add(
            'action',
            'Make sure this computer, the TV and Homey are on the same network, not a guest network, and that no VPN is active.',
        );
        add('action', 'Check the IP address on the TV: Settings > General > Network > Network Status > IP Settings.');
        add(
            'info',
            'On Windows, allow Node.js through the firewall if Windows asks. On macOS, allow Terminal under System Settings > Privacy & Security > Local Network.',
        );
        return withShare(advice);
    }

    if (report.network.sameSubnet === false) {
        add(
            'action',
            'The TV is on another network than this computer. Homey must be on the same network as the TV, so check your router, guest network and VPN settings.',
        );
    }

    const detection = report.tv.detection;
    if (detection && !detection.driver) {
        add('info', `${detection.reason} ${detection.unsupported ?? ''}`.trim());
        return withShare(advice);
    }
    if (detection?.driver) {
        add('action', `In Homey, add this TV with the "${DRIVER_NAMES[detection.driver]}" driver.`);
    }

    const pair = status('pair');
    if (pair === 'fail') {
        if (detection?.driver === 'SamsungEncrypted') {
            add(
                'action',
                'Pairing with the PIN code failed. Check that you typed the PIN shown on the TV, and try again.',
            );
        } else {
            add('action', DEVICE_CONNECTION_MANAGER);
            add(
                'action',
                'If that does not help, turn the TV off at the wall (unplug it for one minute) and try again.',
            );
        }
    } else if (device?.TokenAuthSupport === 'true' && pair === 'pass') {
        add(
            'info',
            'This TV uses a secure connection. When you add it in Homey, the TV asks to allow "homey" once. Choose Allow.',
        );
    }

    if (status('keys') === 'fail' || status('mute') === 'fail') {
        add('action', `The TV did not react to remote control keys. ${DEVICE_CONNECTION_MANAGER}`);
    }

    const volume = getCheck(report, 'volume');
    if (volume?.status === 'warn') {
        const keysWork = status('keys') === 'pass';
        add(
            'info',
            `The volume slider ("Set volume") is not available for this TV in Homey.${keysWork ? ' Volume up/down and mute work with keys.' : ''}`,
        );
    } else if (volume?.status === 'fail') {
        add('info', 'Setting the volume level did not work. Please share this report with the developer.');
    } else if (volume?.status === 'pass') {
        add('ok', 'The volume slider in Homey should work for this TV.');
    }

    for (const app of report.tv.apps) {
        const check = getCheck(report, app.name === 'Netflix' ? 'netflix' : 'youtube');
        if (!check || check.status === 'pass') {
            continue;
        }
        if (app.remoteLaunch?.ok && check.status !== 'fail') {
            add(
                'info',
                `${app.name} only opened over the remote control connection, not the way the Homey app opens apps. The "Launch app" action may fail for ${app.name} on this TV. Please share this report with the developer.`,
            );
            continue;
        }
        if (!app.launch?.ok && !app.retryWithInstalledId?.ok) {
            if (report.tv.installedApps && !app.installedAs) {
                add(
                    'action',
                    `${app.name} does not seem to be installed on the TV. Install it from the app store on the TV, then try again.`,
                );
            } else {
                add(
                    'info',
                    `${app.name} could not be opened (${app.launch?.error}). Please share this report with the developer.`,
                );
            }
        } else if (app.retryWithInstalledId?.ok) {
            add(
                'info',
                `${app.name} only opened with the id your TV reports (${app.installedAs?.appId}). Please share this report with the developer.`,
            );
        }
    }

    if (status('poweroff') === 'fail' && device?.FrameTVSupport === 'true') {
        add(
            'action',
            'This is a Frame TV. In Homey, turn on "Frame TV support" in the advanced settings of the TV device.',
        );
    }

    const wol = status('wol');
    if (wol === 'fail' || wol === 'warn') {
        add('action', POWER_ON_WITH_MOBILE);
        if (
            String(device?.networkType ?? report.tv.ms10?.NetworkType ?? '')
                .toLowerCase()
                .includes('wireless')
        ) {
            add(
                'action',
                'The TV is connected with Wi-Fi. Many Samsung TVs do not wake up over Wi-Fi, or only shortly after being turned off. A network cable is more reliable.',
            );
        }
        add(
            'info',
            'Homey must be on the same network as the TV for Wake-on-LAN to work. Wake-on-LAN does not pass through routers, VPNs or guest networks.',
        );
    } else if (wol === 'pass') {
        const appWay = report.tv.wake[0];
        if (appWay && appWay.cameOnAfterSeconds === undefined && report.tv.wake.length > 1) {
            add(
                'info',
                'The TV only woke up when Wake-on-LAN was sent directly to its network, not the way Homey sends it. Please share this report with the developer.',
            );
        } else {
            add('ok', 'Turning the TV on from Homey should work.');
        }
    }
    if (report.tv.macFromArp && report.tv.macFromTv && report.tv.macFromArp !== report.tv.macFromTv) {
        add(
            'info',
            `The TV reports MAC address ${report.tv.macFromTv}, but answers from ${report.tv.macFromArp}. This is normal when the TV uses a network cable; Homey uses ${report.tv.macFromArp}.`,
        );
    }

    return withShare(advice);
}

function withShare(advice: Advice[]): Advice[] {
    advice.push({
        level: 'info',
        text: `If something still does not work, share the report file with the developer: in the Samsung SmartTV app topic on the Homey Community forum, or in a GitHub issue at ${ISSUES_URL}.`,
    });
    return advice;
}
