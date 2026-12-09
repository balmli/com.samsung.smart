import EventEmitter from 'events';

const Client = require('node-ssdp-lite');
const xmlParser = require('xml2json-light');
const http = require('http.min');

import {DeviceSettings} from './types';
import {SamsungConfig} from './SamsungConfig';

// Search again every hour once the RenderingControl service is found. Until then, retry more often:
// a single SSDP search is one UDP packet, and TVs often don't answer it right after they are turned on.
export const INTERVAL_SSDP_SEARCH = 60 * 60 * 1000;
export const INTERVAL_SSDP_SEARCH_RETRY = 30 * 1000;
const ST_RENDERINGCONTROL = 'urn:schemas-upnp-org:service:RenderingControl:1';
const SERVICE_TYPES = [ST_RENDERINGCONTROL];

// Some TVs never answer volume and mute state requests (e.g. "501 Action Failed" or a timeout).
// After this many failed reads in a row, pause reading the state for STATE_READ_PAUSE_MS.
// Only reads sent to a registered RenderingControl service count: while UPnP is still being
// discovered after start-up, failures don't count.
export const STATE_READ_MAX_FAILURES = 6;
export const STATE_READ_PAUSE_MS = 10 * 60 * 1000;

export class UPnPNotAvailableError extends Error {
    constructor(serviceType: string) {
        super(`Missing service type: ${serviceType}`);
        this.name = 'UPnPNotAvailableError';
    }
}

// SOAP requests to the TV give up after this. Without a timeout, a request the TV never answers
// (e.g. when it powers off mid-request) would never settle and block volume and mute updates.
export const SOAP_REQUEST_TIMEOUT_MS = 5000;

export interface UPnPClient extends EventEmitter {
    /**
     * Check if the TV is online.
     * @param timeout
     */
    apiActive(timeout?: number): Promise<boolean>;

    /**
     * Get the TV's current volume.
     */
    getVolume(): Promise<number | undefined>;

    /**
     * Set the volume of the TV. Rejects when the TV does not accept it, with an UPnPNotAvailableError
     * when the RenderingControl service has not been found.
     * @param volume
     */
    setVolume(volume: number): Promise<void>;

    /**
     * Get the TV's current mute state.
     */
    getMute(): Promise<boolean | undefined>;

    /**
     * Set the mute state of the TV. Rejects when the TV does not accept it.
     * @param muted
     */
    setMute(muted: boolean): Promise<void>;

    /**
     * Whether the TV's RenderingControl service has been found.
     */
    isServiceRegistered(): boolean;

    /**
     *
     */
    search(): Promise<void>;

    /**
     * Forget the found services and search again on the next search(), e.g. after the IP address changed.
     */
    reset(): void;
}

export class UPnPClientImpl extends EventEmitter implements UPnPClient {
    config: SamsungConfig;
    logger: any;
    _ssdpClient: any;
    _services: any;
    _lastSearch: any;
    _stateReadFailures = 0;
    _stateReadPausedUntil?: number;
    private _refreshingLocation = false;
    requestTimeout = SOAP_REQUEST_TIMEOUT_MS;

    constructor({config, logger}: {config: SamsungConfig; logger: any}) {
        super();

        this.config = config;
        this.logger = logger;

        this._ssdpClient = new Client();
        this._ssdpClient.on('response', (msg: any, rinfo: any) => {
            this._onResponse(msg, rinfo);
        });

        this._services = new Map();
        this._lastSearch = undefined;
    }

    async apiActive(timeout?: number): Promise<boolean> {
        const service = this._services.get(ST_RENDERINGCONTROL);
        if (service) {
            try {
                const result = await http.get({
                    uri: service.location,
                    timeout: timeout || 5000,
                });
                const ret = result.response && result.response.statusCode === 200;
                this.logger.verbose(`UPnP apiActive: ${ret}`);
                return ret;
            } catch (err: any) {}
        }
        return false;
    }

    async getVolume(): Promise<number | undefined> {
        if (this.isStateReadPaused()) {
            return;
        }
        try {
            const result = await this.soapRequest(ST_RENDERINGCONTROL, 'GetVolume', '<Channel>Master</Channel>');
            this.onStateReadSucceeded();
            const volumeField = this.getXmlField(result.data, 'CurrentVolume');
            if (volumeField) {
                const volume = parseInt(volumeField);
                this.logger.verbose(`Get volume: ${volume}`);
                return volume;
            }
        } catch (err: any) {
            this.logger.verbose(`Get volume failed:`, err.message);
            this.onStateReadFailed();
        }
    }

    async setVolume(volume: number): Promise<void> {
        if (!(volume >= 0 && volume <= 100)) {
            throw new Error(`Invalid parameter for volume: ${volume}`);
        }
        try {
            await this.soapRequest(
                ST_RENDERINGCONTROL,
                'SetVolume',
                `<Channel>Master</Channel><DesiredVolume>${volume}</DesiredVolume>`,
            );
            this.logger.info(`Set volume: ${volume}`);
        } catch (err: any) {
            this.logger.info(`Set volume failed:`, err.message);
            throw err;
        }
    }

    async getMute(): Promise<boolean | undefined> {
        if (this.isStateReadPaused()) {
            return;
        }
        try {
            const result = await this.soapRequest(ST_RENDERINGCONTROL, 'GetMute', '<Channel>Master</Channel>');
            this.onStateReadSucceeded();
            const muteState = this.getXmlField(result.data, 'CurrentMute') === '1';
            this.logger.verbose(`Get mute state: ${muteState}`);
            return muteState;
        } catch (err: any) {
            this.logger.verbose(`Get mute state failed:`, err.message);
            this.onStateReadFailed();
        }
    }

    isServiceRegistered(): boolean {
        return !!this._services.get(ST_RENDERINGCONTROL)?.controlURL;
    }

    isStateReadPaused(): boolean {
        return this._stateReadPausedUntil !== undefined && Date.now() < this._stateReadPausedUntil;
    }

    private onStateReadSucceeded() {
        this._stateReadFailures = 0;
        this._stateReadPausedUntil = undefined;
    }

    private onStateReadFailed() {
        if (!this.isServiceRegistered()) {
            return;
        }
        this._stateReadFailures++;
        if (this._stateReadFailures >= STATE_READ_MAX_FAILURES) {
            if (this._stateReadFailures === STATE_READ_MAX_FAILURES) {
                this.logger.info(
                    `UPnP volume and mute state failed ${this._stateReadFailures} times in a row, ` +
                        `reading them every ${STATE_READ_PAUSE_MS / 60000} minutes`,
                );
            }
            this._stateReadPausedUntil = Date.now() + STATE_READ_PAUSE_MS;
        }
    }

    async setMute(muted: boolean): Promise<void> {
        try {
            await this.soapRequest(
                ST_RENDERINGCONTROL,
                'SetMute',
                `<Channel>Master</Channel><DesiredMute>${muted ? '1' : '0'}</DesiredMute>`,
            );
            this.logger.info(`Set mute: ${muted}`);
        } catch (err: any) {
            this.logger.info(`Set mute failed:`, err.message);
            throw err;
        }
    }

    async search() {
        const interval = this.isServiceRegistered() ? INTERVAL_SSDP_SEARCH : INTERVAL_SSDP_SEARCH_RETRY;
        if (!this._lastSearch || Date.now() - this._lastSearch > interval) {
            this._lastSearch = Date.now();
            SERVICE_TYPES.map(st => {
                this.logger.info('UPnP search start, type: ', st);
                this._ssdpClient.search(st);
            });
        }
    }

    reset() {
        this.logger.info('UPnP reset');
        this._services.clear();
        this._lastSearch = undefined;
        this._stateReadFailures = 0;
        this._stateReadPausedUntil = undefined;
    }

    private async _onResponse(msg: any, rinfo: any) {
        if (rinfo.address && rinfo.address === this.config.getSetting(DeviceSettings.ipaddress)) {
            this.logger.debug('SSDP', msg, rinfo);
            this.emit('available', {});
            const location = this.getLine(msg, 'LOCATION: ');
            const st = this.getLine(msg, 'ST: ');
            if (!this._services.has(st)) {
                this.logger.info(`SSDP: ${location} ${st}`);
                this._services.set(st, {});
                await this._fetchServicesFromLocation(location, st);
                if (!this._services.get(st)?.controlURL) {
                    // Allow the next search answer to try again.
                    this._services.delete(st);
                }
            } else {
                const service = this._services.get(st);
                if (service?.controlURL && location && service.location !== location && !this._refreshingLocation) {
                    // The TV moved, e.g. to a new port or address: replace the service once the new one is read.
                    this.logger.info(`SSDP: ${st} moved to ${location}`);
                    this._refreshingLocation = true;
                    try {
                        await this._fetchServicesFromLocation(location, st);
                        if (this._services.get(st)?.location === location) {
                            // Failures at the old address must not pause reads at the new one.
                            this._stateReadFailures = 0;
                            this._stateReadPausedUntil = undefined;
                        }
                    } finally {
                        this._refreshingLocation = false;
                    }
                }
            }
        }
        this.emit('device', {
            ip_address: rinfo.address,
        });
    }

    private async _fetchServicesFromLocation(location: any, st: any) {
        try {
            const result = await http.get({
                uri: location,
                timeout: 10000,
            });
            if (result.response && result.response.statusCode === 200) {
                const json = xmlParser.xml2json(result.data);
                if (
                    json &&
                    json.root &&
                    json.root.device &&
                    json.root.device.serviceList &&
                    json.root.device.serviceList.service
                ) {
                    json.root.device.serviceList.service
                        .filter((service: any) => service.serviceType === st)
                        .map((service: any) => {
                            const locUrl = new URL(location);
                            const data = {
                                location: location,
                                url: locUrl.origin,
                                ...service,
                            };
                            this._services.set(st, data);
                            this.logger.info('_fetchServicesFromLocation', data);
                        });
                }
            }
        } catch (err) {
            this.logger.info('_fetchServicesFromLocation error', err);
        }
    }

    private getLine(msg: any, prefix: string) {
        const line = msg.split(/\r?\n/).filter((line: any) => line.startsWith(prefix));
        return line.length > 0 ? line[0].substr(prefix.length) : undefined;
    }

    private async soapRequest(serviceType: any, action: any, args: any): Promise<any> {
        const service = this._services.get(serviceType);
        // While the service description is being fetched, a placeholder without controlURL is stored.
        if (!service?.controlURL) {
            throw new UPnPNotAvailableError(serviceType);
        }
        const uri = `${service.url}${service.controlURL}`;
        const body = `<?xml version="1.0" encoding="utf-8"?>
        <s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
        <s:Body><u:${action} xmlns:u="${service.serviceType}"><InstanceID>0</InstanceID>${args ? args : ''}</u:${action}></s:Body>
        </s:Envelope>`;
        this.logger.debug(`soapRequest: ${serviceType} -> ${uri} ${action}`, body);

        const result = await http.post(
            {
                uri: uri,
                headers: {
                    SOAPAction: `"${service.serviceType}#${action}"`,
                    'content-type': `text/xml`,
                },
                timeout: this.requestTimeout,
            },
            body,
        );

        if (result && result.response.statusCode === 200) {
            this.logger.debug(`soapRequest: ${action}: OK: ${result.data}`);
        } else {
            const msg = `UPnP command "${action}" failed: ${result ? result.response.statusCode : ''} ${result ? result.response.statusMessage : ''}`;
            this.logger.verbose(msg, result.data);
            throw new Error(msg);
        }

        return result;
    }

    private getXmlField(data: string, tag: string): string | undefined {
        const startTag = `<${tag}>`;
        const endTag = `</${tag}>`;
        if (data.indexOf(startTag) >= 0) {
            const state = data.substr(data.indexOf(startTag) + startTag.length);
            return state.substr(0, state.indexOf(endTag));
        }
    }
}
