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
const {SamsungClientImpl} = require("../drivers/Samsung/SamsungClient");
Module._load = originalLoad;
delete require.cache[clientPath];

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
