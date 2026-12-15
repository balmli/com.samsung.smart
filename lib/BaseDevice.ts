import Homey, {FlowCard} from 'homey';

import macaddress from 'macaddress';

import {Logger} from './Logger';
import {SamsungConfig, SamsungConfigImpl} from './SamsungConfig';
import {HomeyIpUtil, HomeyIpUtilImpl} from './HomeyIpUtil';
import {SamsungClient} from './SamsungBase';
import {UPnPClient, UPnPClientImpl, UPnPNotAvailableError} from './UPnPClient';
import {DeviceSettings} from './types';
import {SmartThingsClient} from './SmartThings';

import {keycodes} from './keys';
import {KEY_INPUT_SOURCES, isKeyInputSource, keyForInputSource} from './InputSources';

// Polling the TV more often than this is not supported.
const MIN_POLL_INTERVAL = 10;
// The poll_interval setting's max in the manifest.
const MAX_POLL_INTERVAL = 1000;

const NAME_NOT_SET = 'notset';
const MODEL_NAME_UNKNOWN = 'unknown';

export class BaseDevice extends Homey.Device {
    logger: any;
    config!: SamsungConfig;
    homeyIpUtil!: HomeyIpUtil;
    samsungClient!: SamsungClient;
    smartThingsClient!: SmartThingsClient;
    upnpClient!: UPnPClient;
    turning_onoff_process: boolean | undefined = undefined;
    onOffPollingTimeout?: NodeJS.Timeout;
    onOffCheckTimeout?: NodeJS.Timeout;
    powerStatePollingTimeout?: NodeJS.Timeout;
    protected wakeRetries: number = 0;
    protected deleted?: boolean;
    protected modelNameFetched?: boolean;

    async initDevice(deviceType: string) {
        // @ts-ignore
        this.logger = new Logger({
            logFunc: this.log,
            errorFunc: this.error,
        });

        // @ts-ignore
        this.config = new SamsungConfigImpl({device: this, logger: this.logger});
        this.homeyIpUtil = new HomeyIpUtilImpl();

        this.upnpClient = new UPnPClientImpl({config: this.config, logger: this.logger});
        this.upnpClient.on('available', this.onUPnPAvailable.bind(this));

        await this.updateMacAddress(this.config.getSetting(DeviceSettings.ipaddress));
        await this.setMacAddressHomey();
    }

    async setMacAddressHomey(): Promise<any> {
        let self = this;
        return new Promise((resolve, reject) => {
            macaddress.one(function (err: any, mac: string) {
                if (err) {
                    self.logger.error(err);
                    reject(err);
                } else {
                    self.config
                        .setSetting(DeviceSettings.mac_address_homey, mac)
                        .catch((err: any) => self.logger.error(err));
                    self.logger.info(`Found MAC address for Homey -> ${mac}`);
                    resolve(mac);
                }
            });
        });
    }

    async migrate() {
        try {
            const upnpAvailable = this.getStoreValue('upnp_available');
            this.logger.info(`Migration: upnp_available = ${upnpAvailable}`);
            if (upnpAvailable) {
                if (!this.hasCapability('volume_set')) {
                    await this.addCapability('volume_set');
                    this.logger.info('Migration: added volume_set');
                }
            } else {
                if (this.hasCapability('volume_set')) {
                    await this.removeCapability('volume_set');
                    this.logger.info('Migration: removed volume_set');
                }
            }
            const migVersion = this.getStoreValue('version');
            if (!!migVersion && migVersion < 2) {
                if (!this.getAvailable()) {
                    await this.setAvailable();
                }
            }
            await this.setStoreValue('version', 2);
        } catch (err) {
            this.logger.error('Migration failed', err);
        }
    }

    async registerCapListeners() {
        this.registerCapabilityListener('onoff', async (value, opts) => {
            return this.turnOnOff(value);
        });

        this.registerCapabilityListener('volume_set', async (value, opts) => {
            return this.setVolume(value);
        });

        this.registerCapabilityListener('volume_mute', async (value, opts) => {
            return this.setMuted(value);
        });

        this.registerCapabilityListener('volume_up', async (value, opts) => {
            return this.samsungClient.sendKey('KEY_VOLUP');
        });

        this.registerCapabilityListener('volume_down', async (value, opts) => {
            return this.samsungClient.sendKey('KEY_VOLDOWN');
        });

        this.registerCapabilityListener('channel_up', async (value, opts) => {
            return this.samsungClient.sendKey('KEY_CHUP');
        });

        this.registerCapabilityListener('channel_down', async (value, opts) => {
            return this.samsungClient.sendKey('KEY_CHDOWN');
        });
    }

    // Sets the volume (0 to 1 of the max volume setting). Rejects with a translated message when the TV
    // does not accept it, so Homey shows the error instead of keeping a volume the TV did not get.
    async setVolume(value: number): Promise<void> {
        try {
            await this.upnpClient.setVolume(Math.round(value * this.getSetting(DeviceSettings.max_volume)));
        } catch (err: any) {
            if (err instanceof UPnPNotAvailableError) {
                throw new Error(this.homey.__('errors.volume.not_available'));
            }
            throw new Error(this.homey.__('errors.volume.set_failed', {message: err?.message ?? String(err)}));
        }
    }

    // KEY_MUTE toggles. The maintained driver overrides this to set the requested state.
    async setMuted(muted: boolean): Promise<void> {
        return this.samsungClient.sendKey('KEY_MUTE');
    }

    onKeyAutocomplete(query: string, args: any): Promise<FlowCard.ArgumentAutocompleteResults> {
        return Promise.resolve(
            keycodes.filter((result: any) => {
                return result.name.toLowerCase().indexOf(query.toLowerCase()) > -1;
            }),
        );
    }

    onAppAutocomplete(query: string, args: any): Promise<FlowCard.ArgumentAutocompleteResults> {
        let apps = this.samsungClient.getApps();
        return Promise.resolve(
            (apps === undefined ? [] : apps)
                .map((app: any) => {
                    return {
                        name: app.name,
                        appId: app.appId,
                        dialId: app.dialId,
                    };
                })
                .filter((result: any) => {
                    return result.name.toLowerCase().indexOf(query.toLowerCase()) > -1;
                })
                .sort((a: {name: string}, b: {name: string}) => {
                    if (a.name.toLowerCase() < b.name.toLowerCase()) return -1;
                    if (a.name.toLowerCase() > b.name.toLowerCase()) return 1;
                    return 0;
                }),
        );
    }

    async onInputSourceAutocomplete(query: string, args: any): Promise<FlowCard.ArgumentAutocompleteResults> {
        let inputSources: {id: string; name: string}[] = [];
        if (this.isSmartThingsEnabled()) {
            const stInputSources = await this.smartThingsClient.getStInputSources();
            if (Array.isArray(stInputSources)) {
                inputSources = stInputSources.map((is: any) => ({id: is, name: is}));
            }
        }
        if (inputSources.length === 0) {
            inputSources = KEY_INPUT_SOURCES.map(is => ({...is}));
        }
        return inputSources
            .filter((result: any) => {
                return result.name.toLowerCase().indexOf(query.toLowerCase()) > -1;
            })
            .sort((a: {name: string}, b: {name: string}) => {
                if (a.name.toLowerCase() < b.name.toLowerCase()) return -1;
                if (a.name.toLowerCase() > b.name.toLowerCase()) return 1;
                return 0;
            });
    }

    /**
     * Select an input source from the "Set input source" Flow card. Sources from the fixed list are sent as
     * remote control keys. Other ids come from SmartThings: they use SmartThings while it is enabled, and the
     * matching key otherwise.
     */
    async setInputSource(input_source: string): Promise<void> {
        if (!isKeyInputSource(input_source) && this.isSmartThingsEnabled()) {
            return this.setStInputSource(input_source);
        }
        const key = keyForInputSource(input_source);
        if (!key) {
            throw new Error(this.homey.__('errors.input_source_unsupported', {input_source}));
        }
        return this.samsungClient.sendKey(key);
    }

    setStInputSource(input_source: string) {
        return this.smartThingsClient.setStInputSource(input_source);
    }

    async setPowerState(powerState: boolean): Promise<void> {
        try {
            const power_state_polling = false;
            await this.config
                .setSetting(DeviceSettings.power_state_polling, power_state_polling)
                .catch((err: any) => this.logger.error(err));
            await this.setCapabilityValue('onoff', powerState).catch((err: any) => this.logger.error(err));
            this.logger.info('setPowerState', powerState);
        } catch (err) {
            this.logger.info('setPowerState ERROR', err);
        }
    }

    async onAdded() {
        this.logger.info(`device added: ${this.getData().id}`);
        let settings = this.getSettings();
        if (settings.ipaddress) {
            await this.updateMacAddress(settings.ipaddress);
        } else {
            await this.setUnavailable(this.homey.__('errors.unavailable.ip_address_missing')).catch(err =>
                this.logger.error(err),
            );
        }
    }

    onDeleted() {
        this.deleted = true;
        this.clearPowerStatePolling();
        this.clearOnOffPolling();
        this.clearOnOffTimeout();
        this.logger.verbose('device deleted');
    }

    async checkIPAddress(ipaddress: string) {
        this.logger.info('checkIPAddress', ipaddress);
        const info = await this.samsungClient.pingPort(ipaddress);
        if (info) {
            this.logger.info('TV set available');
            await this.setAvailable();
        } else {
            this.logger.info('TV set unavailable');
            await this.setUnavailable(this.homey.__('errors.unavailable.not_found')).catch(err =>
                this.logger.error(err),
            );
        }
    }

    async updateMacAddress(ipaddress?: string) {
        try {
            if (ipaddress && ipaddress.length > 0) {
                const mac = await this.homey.arp.getMAC(ipaddress);
                if (mac.indexOf(':') >= 0) {
                    this.logger.info(`Found MAC address for IP address: ${ipaddress} -> ${mac}`);
                    await this.config
                        .setSetting(DeviceSettings.mac_address, mac)
                        .catch((err: any) => this.logger.error(err));
                    return true;
                } else {
                    this.logger.info('Invalid MAC address for IP address', ipaddress, mac);
                }
            }
        } catch (err) {
            this.logger.info(`Unable to find MAC address for IP address: ${ipaddress}`);
        }
        return false;
    }

    // Turn on / off

    async turnOnOff(onOff: any) {
        if (this.turning_onoff_process !== undefined) {
            throw new Error(
                this.homey.__(
                    this.turning_onoff_process ? 'errors.onoff.on_in_progress' : 'errors.onoff.off_in_progress',
                ),
            );
        }

        try {
            this.scheduleOnOffPolling();
            this.scheduleOnOffTimeout();
            this.turning_onoff_process = onOff;
            if (onOff) {
                this.wakeRetries = 5;
                await this.samsungClient.wake();
            } else {
                await this.samsungClient.turnOff();
            }
            this.logger.info('turnOnOff: in progress: ' + (onOff ? 'on' : 'off'));
        } catch (err) {
            this.logger.info('turnOnOff: failed: ', err);
            // End the transition, or every later on/off attempt fails with "in progress" and polling stays paused.
            this.turning_onoff_process = undefined;
            this.clearOnOffPolling();
            this.clearOnOffTimeout();
            throw err;
        }
    }

    // On / off polling

    clearOnOffPolling() {
        if (this.onOffPollingTimeout) {
            this.homey.clearTimeout(this.onOffPollingTimeout);
            this.onOffPollingTimeout = undefined;
        }
    }

    scheduleOnOffPolling() {
        this.clearOnOffPolling();
        this.onOffPollingTimeout = this.homey.setTimeout(this.doOnOffPollDevice.bind(this), 1000);
    }

    async doOnOffPollDevice() {
        if (this.deleted) {
            return;
        }
        // Skip is not in turning on / off process ?
        if (this.turning_onoff_process === undefined) {
            return;
        }
        try {
            const onOff = await this.isDeviceOnline(500);
            if (this.turning_onoff_process === onOff) {
                // Finished on / off process
                this.turning_onoff_process = undefined;
                this.clearOnOffPolling();
                this.clearOnOffTimeout();
                this.logger.info('doOnOffPollDevice: finished');
            }
            if (this.turning_onoff_process && !onOff && this.wakeRetries > 0) {
                this.wakeRetries--;
                await this.samsungClient.wake();
            }
        } catch (err) {
            this.logger.info(err);
        } finally {
            this.scheduleOnOffPolling();
        }
    }

    // 30 seconds timeout for on / off polling

    clearOnOffTimeout() {
        if (this.onOffCheckTimeout) {
            this.homey.clearTimeout(this.onOffCheckTimeout);
            this.onOffCheckTimeout = undefined;
        }
    }

    scheduleOnOffTimeout() {
        this.clearOnOffTimeout();
        this.onOffCheckTimeout = this.homey.setTimeout(this.onOnOffTimeout.bind(this), 30000);
    }

    onOnOffTimeout() {
        this.turning_onoff_process = undefined;
        this.clearOnOffPolling();
    }

    // UPnP

    async onUPnPAvailable(event: any) {
        this.logger.info('UPnP is available');
        await this.setStoreValue('upnp_available', true);
        await this.migrate();
    }

    // Power State Polling

    clearPowerStatePolling() {
        if (this.powerStatePollingTimeout) {
            this.homey.clearTimeout(this.powerStatePollingTimeout);
            this.powerStatePollingTimeout = undefined;
        }
    }

    // Seconds between power-state polls from the poll_interval setting: 0 turns polling off, shorter
    // intervals than MIN_POLL_INTERVAL are raised to it, and longer than MAX_POLL_INTERVAL lowered to it
    // (a stored value above the manifest limit would otherwise overflow the timer).
    pollIntervalSeconds(pollInterval: any = this.getSettings().poll_interval): number | undefined {
        if (pollInterval === 0) {
            return undefined;
        }
        if (typeof pollInterval !== 'number' || !Number.isFinite(pollInterval)) {
            return MIN_POLL_INTERVAL;
        }
        return Math.min(MAX_POLL_INTERVAL, Math.max(MIN_POLL_INTERVAL, pollInterval));
    }

    // Schedules the next poll. A positive delay (in seconds) runs the next poll after that delay once, and 0
    // turns polling off. Without a usable delay, the next poll follows the poll_interval setting.
    schedulePowerStatePolling(delay?: number) {
        this.clearPowerStatePolling();
        const seconds =
            delay === 0
                ? undefined
                : typeof delay === 'number' && Number.isFinite(delay) && delay > 0
                  ? Math.min(delay, MAX_POLL_INTERVAL)
                  : this.pollIntervalSeconds();
        if (seconds !== undefined) {
            this.powerStatePollingTimeout = this.homey.setTimeout(this.doPowerStatePolling.bind(this), seconds * 1000);
        }
    }

    async doPowerStatePolling() {
        if (this.deleted) {
            return;
        }

        try {
            // Skip if in turning on / off process ?
            if (this.turning_onoff_process !== undefined) {
                return;
            }

            const onOff =
                this.getSetting(DeviceSettings.power_state_polling) === false
                    ? this.getCapabilityValue('onoff')
                    : await this.isDeviceOnline();

            if (onOff && !this.getAvailable()) {
                await this.setAvailable();
            }
            if (onOff !== undefined && onOff !== this.getCapabilityValue('onoff')) {
                await this.setCapabilityValue('onoff', onOff).catch(err => this.logger.error(err));
            }
            if (onOff) {
                this.logger.verbose('pollDevice: TV is on');
                await this.onDeviceOnline();
            }
        } catch (err) {
            this.logger.info(err);
        } finally {
            this.schedulePowerStatePolling();
        }
    }

    async isDeviceOnline(timeout?: any) {
        const pollMethods = this.pollMethods(timeout).filter(pm => !!pm);
        const pollResults = await Promise.all(pollMethods.map(pm => pm.method));
        const onOff = pollResults.includes(true) ? true : pollResults.includes(false) ? false : undefined;
        this.logger.verbose(
            'isDeviceOnline',
            pollMethods.map(pm => pm.id),
            pollResults,
            onOff,
        );
        return onOff;
    }

    pollMethods(timeout: any): any[] {
        if (this.getSetting(DeviceSettings.power_state)) {
            return [{id: 'apiActive', method: this.samsungClient.apiActive(timeout)}];
        }
        return [
            {id: 'apiActive', method: this.samsungClient.apiActive(timeout)},
            {id: 'upnp', method: this.upnpClient ? this.upnpClient.apiActive(timeout) : undefined},
            {id: 'ping', method: this.samsungClient.pingPort(undefined, undefined, timeout)},
        ];
    }

    async onDeviceOnline() {
        throw new Error('unimplemented');
    }

    // SmartThings

    async initSmartThings() {
        this.homey.setTimeout(async () => {
            this.smartThingsClient.clearStClient();
            const stEnabled = this.isSmartThingsEnabled();
            if (stEnabled) {
                try {
                    await this.smartThingsClient.getStInputSources();
                } catch (err) {
                    this.logger.info('Fetching ST input sources failed', err);
                }
            }
        }, 2000);
    }

    isSmartThingsEnabled() {
        return false;
    }

    async shouldFetchPowerState() {
        if (this.getSetting(DeviceSettings.power_state) === null) {
            try {
                const info = await this.samsungClient.getInfo();
                const hasPowerState = !!(info.device && info.device.PowerState);
                await this.config
                    .setSetting(DeviceSettings.power_state, hasPowerState)
                    .catch((err: any) => this.logger.error(err));
                this.logger.info(`Has PowerState set to: ${hasPowerState}`);
            } catch (err) {
                this.logger.info('Fetching PowerState failed', err);
            }
        }
    }

    // Reads the TV's name and model once per app run, and only stores values the TV actually answered with.
    // A failed request stores nothing, so the next poll tries again. Placeholders stored by older versions
    // after a failed request count as missing.
    async shouldFetchModelName() {
        if (this.modelNameFetched) {
            return;
        }
        const isMissing = (value: any) => !value || value === NAME_NOT_SET || value === MODEL_NAME_UNKNOWN;
        const storedName = this.getSetting(DeviceSettings.name);
        const storedModelName = this.getSetting(DeviceSettings.modelName);
        if (!isMissing(storedName) && !isMissing(storedModelName)) {
            return;
        }

        let info: any;
        try {
            info = await this.samsungClient.getInfo();
            this.logger.verbose('shouldFetchModelName', info);
        } catch (err) {
            this.logger.info('Fetching device info failed', err);
        }
        if (!info) {
            this.logger.info('Fetching device info failed, will try again');
            return;
        }
        this.modelNameFetched = true;

        // Only values the TV answered with are stored, and only where the setting is missing.
        const name = info.name;
        const modelName = info.device?.modelName || info.device?.ModelName;
        if (name && isMissing(storedName)) {
            await this.config.setSetting(DeviceSettings.name, name).catch((err: any) => this.logger.error(err));
            this.logger.info(`Device settings updated. name: ${name}`);
        }
        if (modelName && isMissing(storedModelName)) {
            await this.config
                .setSetting(DeviceSettings.modelName, modelName)
                .catch((err: any) => this.logger.error(err));
            this.logger.info(`Device settings updated. modelName: ${modelName}`);
        }
    }

    async fetchState() {
        try {
            if (this.upnpClient) {
                await this.upnpClient.search();
                if (this.hasCapability('volume_set')) {
                    const volumeState = await this.upnpClient.getVolume();
                    if (volumeState !== undefined) {
                        const volume =
                            Math.round((100 * volumeState) / this.getSetting(DeviceSettings.max_volume)) / 100;
                        if (volume >= 0.0 && volume <= 1.0 && volume !== this.getCapabilityValue('volume_set')) {
                            await this.setCapabilityValue('volume_set', volume).catch(err =>
                                this.logger.error('Error setting volume_set capability', err),
                            );
                            this.logger.verbose('fetchState: volume updated: ', volume);
                        }
                    }
                }
                if (this.hasCapability('volume_mute')) {
                    const muted = await this.upnpClient.getMute();
                    if (muted !== undefined) {
                        if (muted !== this.getCapabilityValue('volume_mute')) {
                            await this.setCapabilityValue('volume_mute', muted).catch(err =>
                                this.logger.error('Error setting volume_mute capability', err),
                            );
                            this.logger.verbose('fetchState: mute updated: ', muted);
                        }
                    }
                }
            }
        } catch (err) {
            this.logger.info('fetchState ERROR', err);
        }
    }

    _delay(ms: number) {
        return new Promise(resolve => {
            this.homey.setTimeout(resolve, ms);
        });
    }
}
