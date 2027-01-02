import net from 'net';
import PairSession from 'homey/lib/PairSession';

import {BaseDriver} from '../../lib/BaseDriver';
import {UPnPClient, UPnPClientImpl} from '../../lib/UPnPClient';
import {SamsungClientImpl} from './SamsungClient';

// The scan asks up to 250 addresses, so each gets a short time to answer.
const SCAN_TIMEOUT_MS = 100;
const TYPED_ADDRESS_TIMEOUT_MS = 2000;

module.exports = class SamsungDriver extends BaseDriver {
    async onInit(): Promise<void> {
        await super.initDriver('Samsung');
        this.samsungClient = new SamsungClientImpl({
            config: this.config,
            port: 8001,
            homeyIpUtil: this.homeyIpUtil,
            logger: this.logger,
        });
    }

    async onPair(session: PairSession): Promise<void> {
        let devices: any[] = [];
        let stopSearch = false;
        let sessionClosed = false;

        // Homey rejects calls on a closed pairing session, and the session can also close during the call.
        const updateSession = async (update: () => unknown): Promise<void> => {
            if (sessionClosed) {
                return;
            }
            try {
                await update();
            } catch (err: any) {
                this.logger.info('Updating the pairing session failed', err?.message);
            }
        };
        const onFound = () => void updateSession(() => session.emit('list_devices', devices));

        const upnpClient: UPnPClient = new UPnPClientImpl({config: this.config, logger: this.logger});
        upnpClient.on('device', async (event: any) => {
            this.logger.info(`UPnP device found: ${event.ip_address})`);
            await this.checkForTV({ipAddress: event.ip_address, devices, onFound});
        });

        session.setHandler('list_devices', async data => {
            try {
                const startIpAddress = await this.homeyIpUtil.getHomeyIpAddress(this.homey);

                upnpClient.search();

                let lastDot = startIpAddress.lastIndexOf('.');
                let ipAddrPrefix = startIpAddress.substring(0, lastDot + 1);
                let ipHomey = Number(startIpAddress.substring(lastDot + 1, startIpAddress.length));
                let first = Math.max(ipHomey - 20, 2);
                let last = Math.min(first + 40, 254);

                const searchTimeout = this.homey.setTimeout(() => {
                    this.logger.info('searchForTVs timeout');
                    stopSearch = true;
                }, 29000);

                for (let i = first; i <= last; i++) {
                    if (stopSearch) {
                        break;
                    }
                    await this.checkForTV({ipAddress: ipAddrPrefix + i, devices, onFound});
                }
                for (let i = 2; i < 255; i++) {
                    if (stopSearch) {
                        break;
                    }
                    if (i < first || i > last) {
                        await this.checkForTV({ipAddress: ipAddrPrefix + i, devices, onFound});
                    }
                }
                this.homey.clearTimeout(searchTimeout);

                if (devices.length === 0) {
                    void updateSession(() => session.showView('ip_address'));
                } else {
                    return devices;
                }
            } catch (err) {
                throw new Error(this.homey.__('pair.no_tvs'));
            }
        });

        session.setHandler('ip_address_entered', async data => {
            this.log('onPair: ip_address_entered:', data);
            let ipAddress = data.ipaddress;

            if (!net.isIP(ipAddress)) {
                throw new Error(this.homey.__('pair.valid_ip_address'));
            }

            // A single typed address gets the normal timeout. The short scan timeout is too short for a TV
            // that takes a moment to answer.
            await this.checkForTV({ipAddress, devices, onFound, timeout: TYPED_ADDRESS_TIMEOUT_MS});
            // devices also holds TVs found by the search, so return the one at the typed address.
            const device = devices.find(d => d.settings.ipaddress === ipAddress);
            if (!device) {
                throw new Error(this.homey.__('pair.no_tvs_on_ip'));
            }

            return device;
        });

        session.setHandler('disconnect', async () => {
            sessionClosed = true;
            stopSearch = true;
        });
    }

    async checkForTV({
        ipAddress,
        devices,
        onFound,
        timeout = SCAN_TIMEOUT_MS,
    }: {
        ipAddress: string;
        devices: any[];
        onFound?: () => void;
        timeout?: number;
    }): Promise<boolean> {
        this.logger.info('checkForTV', ipAddress);
        let info: any;
        let valid: boolean;
        try {
            info = await this.samsungClient.getInfo(ipAddress, timeout);
            valid = this.isValidDevice(info);
        } catch (err: any) {
            // One odd answer must not end the whole search.
            this.logger.info('checkForTV failed', ipAddress, err?.message);
            return false;
        }
        if (valid && devices.find(d => d.data.id === info.id) === undefined) {
            this.logger.info('Found TV: ', ipAddress, info);
            devices.push({
                name: info.name,
                data: {
                    id: info.id,
                },
                settings: {
                    ipaddress: ipAddress,
                    modelName: info.device.modelName,
                    frameTVSupport: info.device.FrameTVSupport === 'true',
                    tokenAuthSupport: info.device.TokenAuthSupport === 'true',
                },
            });
            onFound?.();
            return true;
        }
        return false;
    }

    // Other HTTP services on port 8001 can answer JSON without a device object: they are not TVs.
    private isValidDevice(info: any) {
        return (
            !!info &&
            typeof info.device === 'object' &&
            info.device !== null &&
            (!info.type || info.type !== 'Samsung Speaker') &&
            this.samsungClient.modelClass(info.device.modelName) === undefined
        );
    }
};
