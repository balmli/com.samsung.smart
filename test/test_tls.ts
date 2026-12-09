export {};

import {EventEmitter} from "events";

const expect = require("chai").expect;

import {DeviceSettings} from "../lib/types";
import {HomeyDeviceMock} from "./HomeyDevice";

const created: {uri: string; options: any; socket: FakeWebSocket}[] = [];

class FakeWebSocket extends EventEmitter {
    static OPEN = 1;
    readyState = 1;

    constructor(uri: string, options: any) {
        super();
        created.push({uri, options, socket: this});
    }

    send(message: string, callback?: (err?: any) => void) {
        callback?.();
    }

    close() {}
}

const Module = require("module");
const originalLoad = Module._load;

describe("TLS certificate checks", function () {
    it("loading the app does not switch off certificate checks for the whole app", function () {
        const before = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
        delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
        Module._load = function () {
            const [request] = arguments;
            if (request === "homey") {
                return {App: class {}};
            }
            return originalLoad.apply(this, arguments);
        };
        try {
            // "../app" alone would load app.json. Load a fresh copy, so the check can't pass from a cached module.
            const appPath = require.resolve("../app.ts");
            delete require.cache[appPath];
            require(appPath);
            delete require.cache[appPath];
            expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).to.equal(undefined);
        } finally {
            Module._load = originalLoad;
            if (before === undefined) {
                delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
            } else {
                process.env.NODE_TLS_REJECT_UNAUTHORIZED = before;
            }
        }
    });

    it("the TV websocket connections accept the TV's self-signed certificate themselves", async function () {
        const clientPath = require.resolve("../drivers/Samsung/SamsungClient");
        delete require.cache[clientPath];
        Module._load = function () {
            const [request] = arguments;
            if (request === "ws") {
                return FakeWebSocket;
            }
            return originalLoad.apply(this, arguments);
        };
        let SamsungClientImpl: any;
        try {
            SamsungClientImpl = require("../drivers/Samsung/SamsungClient").SamsungClientImpl;
        } finally {
            Module._load = originalLoad;
            delete require.cache[clientPath];
        }

        const logger = {info: () => undefined, verbose: () => undefined, error: () => undefined, debug: () => undefined};
        const settings: Record<string, any> = {
            [DeviceSettings.ipaddress]: "192.0.2.10",
            [DeviceSettings.tokenAuthSupport]: true,
            [DeviceSettings.token]: "12345678",
            [DeviceSettings.frameTVSupport]: true,
        };
        const client = new SamsungClientImpl({
            device: new HomeyDeviceMock({logger}),
            config: {getSetting: (key: string) => settings[key], setSetting: async () => undefined},
            port: 8001,
            homeyIpUtil: undefined,
            logger,
        });
        client.artRequestTimeout = 10;

        const pairing = client.pair().catch(() => undefined);
        const connecting = client._connection().catch(() => undefined);
        await client.artMode(true).catch(() => undefined);

        // Close the fake sockets, so pairing and connecting settle and clear their timers.
        // Pending timers would keep Mocha from exiting for up to 45 seconds.
        for (const {socket} of created) {
            socket.emit("close");
        }
        await Promise.all([pairing, connecting]);
        client._clearSocketTimeout();

        expect(created.map(c => c.uri.split("/api")[0])).to.eql([
            "wss://192.0.2.10:8002",
            "wss://192.0.2.10:8002",
            "wss://192.0.2.10:8002",
        ]);
        for (const {options} of created) {
            expect(options.rejectUnauthorized).to.equal(false);
        }
    });
});
