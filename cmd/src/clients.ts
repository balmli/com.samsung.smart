import {SamsungConfig, SamsungConfigImpl} from '../../lib/SamsungConfig';
import {SamsungClient} from '../../lib/SamsungBase';
import {HomeyIpUtilImpl} from '../../lib/HomeyIpUtil';
import {UPnPClientImpl} from '../../lib/UPnPClient';
import {DeviceSettings} from '../../lib/types';
import {SamsungClientImpl} from '../../drivers/Samsung/SamsungClient';
import {SamsungEncryptedClientImpl} from '../../drivers/SamsungEncrypted/SamsungEncryptedClient';
import {SamsungLegacyClientImpl} from '../../drivers/SamsungLegacy/SamsungLegacyClient';

import en from '../../locales/en.json';
import {CaptureLog} from './log';
import {arpLookup, localAddressFor, normalizeMac} from './network';
import type {DriverId} from './model';

/**
 * How long the user has to answer the permission popup on the TV. The client's own pairing and connect
 * timeouts are set above this, so the CLI's limit fires first and the report explains an unanswered popup.
 */
export const TV_ANSWER_TIMEOUT_MS = 60 * 1000;

/** Same text as the app shows in Homey, from locales/en.json, with __name__ placeholders filled in. */
export function translate(key: string, tokens?: Record<string, unknown>): string {
    const value = key.split('.').reduce((node: any, part) => node?.[part], en as any);
    let text = typeof value === 'string' ? value : key;
    for (const [name, token] of Object.entries(tokens ?? {})) {
        text = text.split(`__${name}__`).join(String(token));
    }
    return text;
}

/**
 * Just enough of Homey for the app's protocol clients to run on a computer:
 * translations, timers, ARP lookup and the "Homey" (here: this computer's) IP address.
 */
export function createHomeyShim(tvIp: () => string | undefined) {
    const homey = {
        __: translate,
        setTimeout: (callback: (...args: any[]) => void, ms: number, ...args: any[]) =>
            setTimeout(callback, ms, ...args),
        clearTimeout: (timer: NodeJS.Timeout) => clearTimeout(timer),
        arp: {
            getMAC: async (ip: string) => (await arpLookup(ip)) ?? '',
        },
        cloud: {
            getLocalAddress: async () => {
                const ip = tvIp();
                const local = ip ? await localAddressFor(ip) : undefined;
                return `${local ?? '127.0.0.1'}:80`;
            },
        },
    };
    const device = {
        homey,
        getData: () => ({id: 'samsung-tv-diagnostics'}),
        getSetting: () => undefined,
        setSettings: async () => {},
    };
    return {homey, device};
}

export interface ClientSet {
    driver: DriverId;
    config: SamsungConfig;
    client: SamsungClient & Record<string, any>;
    /** Throws away the client (and any stuck command queue or socket) and creates a new one with the same settings. */
    reset(): void;
    upnp(): UPnPClientImpl;
}

export function createClients(driver: DriverId, ip: string, log: CaptureLog): ClientSet {
    const logger = log.createAppLogger();
    const config = new SamsungConfigImpl({logger});
    const {device} = createHomeyShim(() => config.getSetting(DeviceSettings.ipaddress));
    const homeyIpUtil = new HomeyIpUtilImpl();

    config.setSetting(DeviceSettings.ipaddress, ip);
    config.setSetting(DeviceSettings.delay_keys, 300);
    config.setSetting(DeviceSettings.delay_channel_keys, 1250);

    // Wrap setSetting so tokens and keys the TV hands out are kept out of the report.
    const setSetting = config.setSetting.bind(config);
    config.setSetting = (key: DeviceSettings, value: any) => {
        if ([DeviceSettings.token, DeviceSettings.identityAesKey, DeviceSettings.identitySessionId].includes(key)) {
            log.addSecret(value);
        }
        return setSetting(key, value);
    };

    const create = (): any => {
        const common = {device: device as any, config, homeyIpUtil, logger};
        switch (driver) {
            case 'Samsung': {
                const client = new SamsungClientImpl({...common, port: 8001, connectionTimeout: 60 * 1000});
                client.pairTimeout = TV_ANSWER_TIMEOUT_MS + 5000;
                client.connectTimeout = TV_ANSWER_TIMEOUT_MS + 5000;
                return client;
            }
            case 'SamsungEncrypted':
                return new SamsungEncryptedClientImpl({...common, port: 8001});
            case 'SamsungLegacy':
                return new SamsungLegacyClientImpl({...common, port: 55000});
        }
    };

    const set: ClientSet = {
        driver,
        config,
        client: create(),
        reset() {
            try {
                set.client.socket?.close();
            } catch {}
            set.client = create();
        },
        upnp() {
            return new UPnPClientImpl({config, logger});
        },
    };
    return set;
}

/** The legacy protocol sends this computer's MAC address when it connects, like Homey sends its own. */
export function legacyComputerMac(interfaces: {address: string; mac: string}[], localAddress?: string): string {
    const iface = interfaces.find(i => i.address === localAddress) ?? interfaces[0];
    return normalizeMac(iface?.mac) ?? '00:00:00:00:00:00';
}
