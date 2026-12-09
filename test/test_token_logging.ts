export {};

import {EventEmitter} from "events";

const expect = require("chai").expect;

import {DeviceSettings} from "../lib/types";
import {HomeyDeviceMock} from "./HomeyDevice";

const sockets: FakeWebSocket[] = [];

class FakeWebSocket extends EventEmitter {
    static OPEN = 1;
    readyState = 1;
    uri: string;

    constructor(uri: string) {
        super();
        this.uri = uri;
        sockets.push(this);
    }

    send(message: string, callback?: (err?: any) => void) {
        callback?.();
    }

    close() {}

    receive(message: any) {
        this.emit("message", Buffer.from(JSON.stringify(message)));
    }
}

// Load a fresh copy of the client with the ws module replaced, so no real connection is made.
const Module = require("module");
const originalLoad = Module._load;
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

const TOKEN = "17283946";
const NEW_TOKEN = "55512345";

function createClient() {
    const logged: string[] = [];
    const capture = (...args: any[]) => {
        logged.push(args.map(a => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    };
    const logger = {info: capture, verbose: capture, error: capture, debug: capture};
    const settings: Record<string, any> = {
        [DeviceSettings.ipaddress]: "192.0.2.10",
        [DeviceSettings.tokenAuthSupport]: true,
        [DeviceSettings.token]: TOKEN,
    };
    const client = new SamsungClientImpl({
        device: new HomeyDeviceMock({logger}),
        config: {
            getSetting: (key: string) => settings[key],
            setSetting: async () => undefined,
        },
        port: 8001,
        homeyIpUtil: undefined,
        logger,
    });
    return {client, logged};
}

const tick = () => new Promise(resolve => setImmediate(resolve));

describe("Samsung token logging", function () {
    beforeEach(function () {
        sockets.length = 0;
    });

    it("does not log the token when connecting and receiving a new token", async function () {
        const {client, logged} = createClient();
        const result = client.sendKey("KEY_MUTE");
        await tick();
        expect(sockets[0].uri).to.contain(`token=${TOKEN}`);
        sockets[0].receive({event: "ms.channel.connect", data: {token: NEW_TOKEN}});
        await result;
        client._clearSocketTimeout();

        expect(logged.length).to.be.greaterThan(0);
        for (const line of logged) {
            expect(line).to.not.contain(TOKEN);
            expect(line).to.not.contain(NEW_TOKEN);
        }
    });

    it("does not log the token when pairing", async function () {
        const {client, logged} = createClient();
        const result = client.pair();
        await tick();
        sockets[0].receive({event: "ms.channel.connect", data: {token: NEW_TOKEN}});
        expect(await result).to.equal(NEW_TOKEN);

        expect(logged.length).to.be.greaterThan(0);
        for (const line of logged) {
            expect(line).to.not.contain(NEW_TOKEN);
        }
    });
});

describe("SamsungDevice.pairDevice token logging", function () {
    it("does not log the token it stores", async function () {
        Module._load = function () {
            const [request] = arguments;
            if (request === "homey") {
                return {Device: class {}};
            }
            return originalLoad.apply(this, arguments);
        };
        let SamsungDevice: any;
        try {
            SamsungDevice = require("../drivers/Samsung/device");
        } finally {
            Module._load = originalLoad;
        }
        const logged: string[] = [];
        const capture = (...args: any[]) => logged.push(args.map(a => String(a)).join(" "));
        const stored = new Map<string, any>();
        const device = Object.create(SamsungDevice.prototype);
        device.logger = {info: capture, verbose: capture, error: capture, debug: capture};
        device.pairRetries = 3;
        device.getSetting = (key: string) => (key === DeviceSettings.tokenAuthSupport ? true : stored.get(key));
        device.config = {setSetting: async (key: string, value: any) => stored.set(key, value)};
        device._delay = async () => undefined;
        device.samsungClient = {pair: async () => NEW_TOKEN};

        await device.pairDevice(0);
        expect(stored.get(DeviceSettings.token)).to.equal(NEW_TOKEN);
        for (const line of logged) {
            expect(line).to.not.contain(NEW_TOKEN);
        }
    });
});

describe("redactToken", function () {
    const {redactToken} = require("../drivers/Samsung/SamsungClient");

    it("redacts the token in a URI and in a message", function () {
        expect(redactToken("wss://192.0.2.10:8002/api/v2/channels/x?name=aG9tZXk=&token=123&x=1")).to.equal(
            "wss://192.0.2.10:8002/api/v2/channels/x?name=aG9tZXk=&token=***&x=1",
        );
        expect(redactToken('{"event":"ms.channel.connect","data":{"token": "123","id":"x"}}')).to.equal(
            '{"event":"ms.channel.connect","data":{"token": "***","id":"x"}}',
        );
    });
});

describe("Samsung Encrypted pairing key logging", function () {
    it("does not log the session id or AES key from pairing", async function () {
        const Module = require("module");
        const originalLoad = Module._load;
        Module._load = function () {
            const [request] = arguments;
            if (request === "homey") {
                return {Driver: class {}};
            }
            return originalLoad.apply(this, arguments);
        };
        const SamsungEncryptedDriver = require("../drivers/SamsungEncrypted/driver");
        Module._load = originalLoad;

        const logged: string[] = [];
        const capture = (...args: any[]) => {
            logged.push(args.map(a => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
        };
        const handlers = new Map<string, Function>();
        const driver = Object.create(SamsungEncryptedDriver.prototype);
        driver.log = capture;
        driver.logger = {info: capture, verbose: capture, error: capture, debug: capture};
        driver.homey = {__: (key: string) => key};
        driver.config = {setSetting: async () => undefined};
        driver.samsungClient = {
            getInfo: async () => ({DeviceName: "TV", ModelName: "UE48H6400", Model: "14_X"}),
            modelClass: () => "sakep",
        };
        driver.samsungEncryptedClient = {
            getDuidFromInfo: () => "duid",
            confirmPin: async () => "request-1",
            acknowledgeRequestId: async () => ({sessionId: "SESSION-9876", aesKey: "AESKEY-ABCDEF"}),
            showPinPage: async () => undefined,
            startPairing: async () => undefined,
            hidePinPage: async () => undefined,
        };
        const session = {
            setHandler: (event: string, handler: Function) => handlers.set(event, handler),
            showView: async () => undefined,
        };
        await driver.onPair(session);
        await handlers.get("ip_address_entered")!({ipaddress: "192.0.2.10"});
        expect(await handlers.get("pincode")!(["1", "2", "3", "4"])).to.equal(true);
        // A second attempt logs the devices again, which now carry the keys.
        await handlers.get("pincode")!(["1", "2", "3", "4"]).catch(() => undefined);

        for (const line of logged) {
            expect(line).to.not.contain("SESSION-9876");
            expect(line).to.not.contain("AESKEY-ABCDEF");
        }
    });
});
