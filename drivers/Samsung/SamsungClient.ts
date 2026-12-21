import {randomUUID} from 'crypto';

import {DEFAULT_NAME, DeviceSettings} from '../../lib/types';
import {SamsungBase, SamsungClient} from '../../lib/SamsungBase';

const WebSocket = require('ws');

const ART_CHANNEL = 'com.samsung.art-app';

// Anyone with the pairing token and network access can control the TV, so it must never reach the log.
export function redactToken(text: any): any {
    if (typeof text !== 'string') {
        return text;
    }
    return text.replace(/([?&]token=)[^&\s"]+/g, '$1***').replace(/("token"\s*:\s*")[^"]*"/g, '$1***"');
}

export class SamsungClientImpl extends SamsungBase implements SamsungClient {
    artRequestTimeout = 10000;
    // Time for the user to answer the permission popup on the TV. The diagnostics CLI sets this (and
    // connectTimeout) above its own limit, so the CLI's limit fires first and explains an unanswered popup.
    pairTimeout = 45000;
    // How long to wait for the TV to accept a connection. Long enough for the user to answer the permission popup.
    connectTimeout = 30000;

    protected getApplicationRequestError(statusCode: number): string | undefined {
        return statusCode === 401 ? this.device?.homey.__('errors.app_request_401') : undefined;
    }

    // Newer TVs answer 403 for some DIAL apps (e.g. YouTube), but launch them by Samsung app ID.
    protected shouldFallBackFromDial(err: any): boolean {
        return err === this.device?.homey.__('errors.app_request_403');
    }

    getUri(ipAddress?: string) {
        return `http://${ipAddress || this.config.getSetting(DeviceSettings.ipaddress)}:${this.port}/api/v2/`;
    }

    // Settles once: with the token from the TV's first message, or with an error when the TV answers without
    // a token, the connection fails or closes, or nothing arrives within pairTimeout.
    async pair(): Promise<string> {
        return new Promise((resolve, reject) => {
            const uri = this.getWsUri(true);
            this.logger.info(`Pair to ${uri}`);

            const ws = this.createWebSocket(uri);
            let settled = false;
            const finish = (err?: Error, token?: string) => {
                if (settled) {
                    return;
                }
                settled = true;
                this.device?.homey.clearTimeout(timeout);
                try {
                    ws.close();
                } catch (closeErr: any) {
                    this.logger.verbose('pair: close failed', closeErr);
                }
                if (err) {
                    this.logger.info('Pair failed:', err.message);
                    reject(err);
                } else {
                    resolve(token!);
                }
            };
            const timeout = this.device?.homey.setTimeout(
                () => finish(new Error('pairing timed out')),
                this.pairTimeout,
            );

            ws.on('message', (response: any) => {
                const message = Buffer.isBuffer(response) ? response.toString() : response;
                this.logger.verbose('pair: message: ', redactToken(message));
                let data: any;
                try {
                    data = JSON.parse(message);
                } catch (err: any) {
                    return finish(new Error('invalid message from the TV'));
                }
                if (!data || typeof data !== 'object') {
                    return finish(new Error('invalid message from the TV'));
                }

                // Got the token
                if (data.data && data.data.token) {
                    this.logger.verbose('pair: got a token');
                    finish(undefined, data.data.token);
                } else {
                    finish(new Error(`no token (${data.event})`));
                }
            })
                .on('close', () => finish(new Error('connection closed')))
                .on('error', (error: any) => {
                    this.logger.info('Pair error', error);
                    finish(error instanceof Error ? error : new Error(String(error)));
                });
        });
    }

    async getListOfApps(): Promise<any> {
        return this.connectAndSend({
            method: 'ms.channel.emit',
            params: {
                event: 'ed.installedApp.get',
                to: 'host',
            },
        });
    }

    async turnOn(): Promise<void> {
        return this.sendKey('KEY_POWER');
    }

    async turnOff(): Promise<void> {
        return this.config.getSetting(DeviceSettings.frameTVSupport)
            ? this.holdKey('KEY_POWER', 5000)
            : this.sendKey('KEY_POWER');
    }

    async sendKey(aKey: string, aCmd?: string): Promise<void> {
        return this.connectAndSend({
            method: 'ms.remote.control',
            params: {
                Cmd: aCmd || 'Click',
                DataOfCmd: aKey,
                Option: 'false',
                TypeOfRemote: 'SendRemoteKey',
            },
        });
    }

    async mouseMove(posX: number, posY: number): Promise<any> {
        return this.connectAndSend({
            method: 'ms.remote.control',
            params: {
                Cmd: 'Move',
                Position: {
                    x: posX,
                    y: posY,
                    Time: +new Date(),
                },
                TypeOfRemote: 'ProcessMouseDevice',
            },
        });
    }

    async mouseClick(left = true): Promise<any> {
        return this.connectAndSend({
            method: 'ms.remote.control',
            params: {
                Cmd: left ? 'LeftClick' : 'RightClick',
                TypeOfRemote: 'ProcessMouseDevice',
            },
        });
    }

    async sendText(text: string): Promise<any> {
        return this.connectAndSend({
            method: 'ms.remote.control',
            params: {
                Cmd: this.base64Encode(text),
                DataOfCmd: 'base64',
                TypeOfRemote: 'SendInputString',
            },
        });
    }

    async sendInputEnd(): Promise<any> {
        return this.connectAndSend({
            method: 'ms.remote.control',
            params: {
                TypeOfRemote: 'SendInputEnd',
            },
        });
    }

    async launchBrowser(url: string): Promise<any> {
        return this.connectAndSend({
            method: 'ms.channel.emit',
            params: {
                event: 'ed.apps.launch',
                to: 'host',
                data: {
                    appId: 'org.tizen.browser',
                    action_type: 'NATIVE_LAUNCH',
                    metaTag: url,
                },
            },
        });
    }

    async launchYouTube(videoId: string): Promise<void> {
        try {
            await this.launchApp({name: 'YouTube', appId: '', dialId: 'YouTube'}, 'v=' + videoId);
            this.logger.verbose(`launchYouTube: started YouTube with video ID: ${videoId}`);
        } catch (err: any) {
            this.logger.info(`launchYouTube: error starting Youtube for video ID: ${videoId}`, err);
            const message = err instanceof Error ? err.message : String(err);
            throw new Error(this.device?.homey.__('errors.app.start_youtube', {message}));
        }
    }

    // Frame TVs take Art Mode requests on their own websocket channel. The TV answers ms.channel.ready when it
    // accepts requests, and replies to each request with a d2d_service_message carrying the request id.
    async artMode(onOff: boolean): Promise<void> {
        if (!this.config.getSetting(DeviceSettings.frameTVSupport)) {
            throw new Error(this.device?.homey.__('errors.frame_is_not_supported'));
        }
        await this.sendArtRequest({request: 'set_artmode_status', value: onOff ? 'on' : 'off'});
    }

    protected createWebSocket(uri: string): any {
        try {
            return new WebSocket(uri, {
                rejectUnauthorized: false,
            });
        } catch (err: any) {
            // ws puts the whole URI, token included, in the error (e.g. "Invalid URL: wss://...&token=...").
            this.logger.info('createWebSocket failed', redactToken(err?.message));
            if (err instanceof SyntaxError || /Invalid URL/.test(err?.message)) {
                throw new Error(this.device?.homey.__('errors.conn.invalid_ip_address'));
            }
            throw new Error(redactToken(err?.message ?? String(err)));
        }
    }

    private sendArtRequest(request: Record<string, any>): Promise<any> {
        const id = randomUUID();
        const tokenAuthSupport = this.config.getSetting(DeviceSettings.tokenAuthSupport);
        const token = this.config.getSetting(DeviceSettings.token);
        const uri = this.getWsUri(tokenAuthSupport, token, ART_CHANNEL);

        return new Promise((resolve, reject) => {
            let finished = false;
            let timeout: any;
            const ws = this.createWebSocket(uri);

            const finish = (err?: Error, result?: any) => {
                if (finished) {
                    return;
                }
                finished = true;
                this.device?.homey.clearTimeout(timeout);
                try {
                    ws.close();
                } catch (closeErr: any) {
                    this.logger.verbose('artRequest: close failed', closeErr);
                }
                if (err) {
                    this.logger.info(`artRequest: ${request.request} failed`, err.message);
                    reject(err);
                } else {
                    this.logger.info(`artRequest: ${request.request} done`);
                    resolve(result);
                }
            };
            const failed = (message: string) =>
                finish(new Error(this.device?.homey.__('errors.frame.art_mode_failed', {message})));

            timeout = this.device?.homey.setTimeout(
                () => finish(new Error(this.device?.homey.__('errors.frame.art_mode_timeout'))),
                this.artRequestTimeout,
            );

            ws.on('message', (response: any) => {
                let data: any;
                try {
                    data = JSON.parse(Buffer.isBuffer(response) ? response.toString() : response);
                } catch (err: any) {
                    return;
                }
                this.logger.verbose('artRequest: message', data.event);
                if (data.event === 'ms.channel.ready') {
                    this.logger.info('artRequest', request);
                    ws.send(
                        JSON.stringify({
                            method: 'ms.channel.emit',
                            params: {
                                event: 'art_app_request',
                                to: 'host',
                                data: JSON.stringify({...request, id, request_id: id}),
                            },
                        }),
                    );
                } else if (data.event === 'ms.channel.unauthorized') {
                    failed('unauthorized');
                } else if (data.event === 'd2d_service_message') {
                    let payload: any;
                    try {
                        payload = typeof data.data === 'string' ? JSON.parse(data.data) : data.data;
                    } catch (err: any) {
                        return;
                    }
                    if (!payload || (payload.request_id ?? payload.id) !== id) {
                        return;
                    }
                    if (payload.event === 'error') {
                        failed(`error ${payload.error_code ?? 'unknown'}`);
                    } else {
                        finish(undefined, payload);
                    }
                }
            })
                .on('error', (err: any) => failed(err?.message || String(err)))
                .on('close', () => failed('connection closed'));
        });
    }

    async _connection() {
        return new Promise((resolve, reject) => {
            // A socket that is closing (ws waits up to 30 s for the TV to answer the close) is not reused.
            if (
                this.socket &&
                this.socket.readyState !== WebSocket.CONNECTING &&
                this.socket.readyState !== WebSocket.OPEN
            ) {
                this._clearSocketTimeout();
                this.socket = null;
            }
            if (this.socket) {
                this._addSocketTimeout();
                resolve(true);
            } else {
                let tokenAuthSupport = this.config.getSetting(DeviceSettings.tokenAuthSupport);
                let token = this.config.getSetting(DeviceSettings.token);
                this.logger.verbose('_connection: tokenAuthSupport:', tokenAuthSupport, ', has token:', !!token);

                const hostPort = this.getHostPort(tokenAuthSupport);
                const uri = this.getWsUri(tokenAuthSupport, token);

                const self = this;
                const socket = this.createWebSocket(uri);
                this.socket = socket;

                this.logger.verbose('_connection', tokenAuthSupport, redactToken(uri));

                // Settles once: on ms.channel.connect, or with an error. Until then, any other end of the
                // connection (refused permission, close, no answer) must reject, or the command queue stays blocked.
                let settled = false;
                const connected = () => {
                    if (!settled) {
                        settled = true;
                        this.device?.homey.clearTimeout(connectTimer);
                        resolve(true);
                    }
                };
                const failed = (msg: any) => {
                    if (settled) {
                        return;
                    }
                    settled = true;
                    this.device?.homey.clearTimeout(connectTimer);
                    if (this.socket === socket) {
                        this._clearSocketTimeout();
                        this.socket = null;
                    }
                    try {
                        socket.close();
                    } catch (closeErr: any) {
                        this.logger.verbose('_connection: close failed', closeErr);
                    }
                    reject(msg);
                };
                const connectTimer = this.device?.homey.setTimeout(() => {
                    const msg = self.device?.homey.__('errors.conn.connection_timedout');
                    self.logger.info(`Socket connect timeout:`, msg);
                    failed(msg);
                }, this.connectTimeout);

                socket
                    .on('message', (response: any) => {
                        const message = Buffer.isBuffer(response) ? response.toString() : response;
                        this.logger.verbose('WS message: ', redactToken(message));
                        let data: any;
                        try {
                            data = JSON.parse(message);
                        } catch (err: any) {
                            this.logger.info('_connection: invalid message from the TV');
                            return;
                        }
                        if (!data || typeof data !== 'object') {
                            return;
                        }

                        if (data.event === 'ms.channel.connect') {
                            if (data.data && data.data.token) {
                                const token = data.data.token;
                                this.logger.info('_connection: got a new token');
                                self.config
                                    .setSetting(DeviceSettings.token, token)
                                    .catch((err: any) => this.logger.error(err));
                            }

                            this._addSocketTimeout();

                            connected();
                        } else if (data.event === 'ms.channel.unauthorized') {
                            const msg = self.device?.homey.__('errors.conn.unauthorized');
                            self.logger.info(`Socket unauthorized:`, msg);
                            failed(msg);
                        } else if (data.event === 'ms.channel.timeOut') {
                            // The TV did not show, or nobody answered, its question to allow Homey. Some TVs
                            // answer at once when Homey is denied or blocked in Device Connection Manager.
                            const msg = self.device?.homey.__('errors.conn.not_accepted');
                            self.logger.info(`Socket not accepted:`, msg);
                            failed(msg);
                        } else if (data.event === 'ed.installedApp.get') {
                            try {
                                const apps = data.data.data;
                                if (apps && apps.length > 0) {
                                    this.logger.info(`_connection: got ${apps.length} apps`);
                                    this.mergeApps(apps.map((a: any) => ({appId: a.appId, name: a.name})));
                                    this.logger.verbose(`_connection: after merge:`, this.getApps());
                                }
                            } catch (err: any) {}
                        }
                    })
                    .on('close', () => {
                        if (this.socket === socket) {
                            this._clearSocketTimeout();
                            this.socket = null;
                        }
                        const msg = self.device?.homey.__('errors.conn.connection_closed');
                        failed(msg);
                    })
                    .on('error', (err: any) => {
                        if (settled) {
                            // Errors after the connection was accepted or given up are handled by 'close'.
                            self.logger.verbose('Socket error after connect:', err?.message ?? err);
                            return;
                        }
                        if (err.code && err.code === 'ECONNREFUSED') {
                            const msg = self.device?.homey.__('errors.connection_refused', {
                                address: err.address,
                                port: err.port,
                            });
                            self.logger.info(`Socket connect failed:`, msg);
                            failed(msg);
                        } else if (err.code && err.code === 'EHOSTUNREACH') {
                            const msg = self.device?.homey.__('errors.connection_hostunreachable', {
                                address: err.address,
                                port: err.port,
                            });
                            self.logger.info(`Socket connect failed:`, msg);
                            failed(msg);
                        } else if (err.code && err.code === 'ENETUNREACH') {
                            const msg = self.device?.homey.__('errors.connection_netunreachable', {
                                address: err.address,
                                port: err.port,
                            });
                            self.logger.info(`Socket connect failed:`, msg);
                            failed(msg);
                        } else if ((err.code && err.code === 'ETIMEDOUT') || err.toString().indexOf('ETIMEDOUT') >= 0) {
                            const msg = self.device?.homey.__('errors.conn.connection_timedout');
                            self.logger.info(`Socket timeout:`, msg);
                            failed(msg);
                        } else if (
                            (err.code && err.code === 'ECONNRESET') ||
                            err.toString().indexOf('ECONNRESET') >= 0
                        ) {
                            const msg = self.device?.homey.__('errors.conn.connection_reset');
                            self.logger.info(`Socket connection reset:`, msg);
                            failed(msg);
                        } else if (err.toString().indexOf('invalid status code 1005') >= 0) {
                            if (!this.config.getSetting(DeviceSettings.tokenAuthSupport)) {
                                const msg = self.device?.homey.__('errors.conn.token_missing');
                                self.logger.info(`Socket token:`, msg);
                                failed(msg);
                            } else if (!this.config.getSetting(DeviceSettings.token)) {
                                // Secure connection is on, but the TV has not given Homey a token yet.
                                const msg = self.device?.homey.__('errors.conn.not_accepted');
                                self.logger.info(`Socket token:`, msg);
                                failed(msg);
                            } else {
                                const msg = self.device?.homey.__('errors.conn.token_error');
                                self.logger.info(`Socket token:`, msg);
                                failed(msg);
                            }
                        } else {
                            self.logger.error('Socket error:', err);
                            failed(self.device?.homey.__('errors.connection_unknown', {message: err}));
                        }
                    });
            }
        });
    }

    // Closes the open connection, so the next command connects with the current settings. The reference is
    // dropped at once: ws can wait up to 30 s for the close to finish, and the next command must not wait
    // for that. The socket's handlers only act while it is the current socket. A connection still waiting
    // for the TV is settled by its close handler.
    closeConnection() {
        const socket = this.socket;
        if (!socket) {
            return;
        }
        this.logger.info('closeConnection');
        this._dropSocket(socket);
    }

    private _dropSocket(socket: any) {
        this._clearSocketTimeout();
        if (this.socket === socket) {
            this.socket = null;
        }
        try {
            socket.close();
        } catch (err: any) {
            this.logger.verbose('close failed', err);
        }
    }

    _addSocketTimeout() {
        this._clearSocketTimeout();
        this.socketTimeout = this.device?.homey.setTimeout(() => this._onSocketTimeout(), this.connectionTimeout);
    }

    _clearSocketTimeout() {
        if (this.socketTimeout) {
            this.device?.homey.clearTimeout(this.socketTimeout);
            this.socketTimeout = undefined;
        }
    }

    _onSocketTimeout() {
        if (this.socket) {
            this.logger.verbose('_onSocketTimeout');
            this._dropSocket(this.socket);
        }
    }

    private async connectAndSend(aCmd: any): Promise<any> {
        const self = this;
        return this._commandQueue.add(
            () =>
                new Promise(async (resolve, reject) => {
                    try {
                        await this._connection();
                    } catch (err: any) {
                        return reject(err);
                    }
                    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
                        const msg = self.device?.homey.__('errors.conn.readystate_not_open');
                        self.logger.info('Socket not ready:', msg);
                        return reject(msg);
                    }
                    this.logger.info('connectAndSend', aCmd);
                    try {
                        this.socket.send(JSON.stringify(aCmd), (error: any) => {
                            if (error) {
                                reject(error);
                            } else {
                                resolve(true);
                            }
                        });
                    } catch (err: any) {
                        const msg = self.device?.homey.__('errors.conn.send_failed', {message: err.message});
                        self.logger.info(`Socket send failed:`, msg);
                        reject(msg);
                    }
                }),
        );
    }

    private getHostPort(tokenAuthSupport: boolean) {
        // A space before or after the address (easy to type in the settings) would make the URI invalid.
        const ipAddress = String(this.config.getSetting(DeviceSettings.ipaddress) ?? '').trim();
        return `${tokenAuthSupport ? 'wss' : 'ws'}://${ipAddress}:${tokenAuthSupport ? 8002 : 8001}`;
    }

    private getWsUri(tokenAuthSupport: boolean, token?: string, channel = 'samsung.remote.control') {
        const app_name_base64 = this.base64Encode(DEFAULT_NAME);
        const tokenPart = token ? '&token=' + token : '';
        return `${this.getHostPort(tokenAuthSupport)}/api/v2/channels/${channel}?name=${app_name_base64}${tokenPart}`;
    }
}
