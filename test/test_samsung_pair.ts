import {EventEmitter} from "events";
import {expect} from "chai";

import {DeviceSettings} from "../lib/types";
import {HomeyDeviceMock} from "./HomeyDevice";
import {SamsungClientImpl} from "../drivers/Samsung/SamsungClient";

class FakeSocket extends EventEmitter {
    closed = false;

    close() {
        if (!this.closed) {
            this.closed = true;
            this.emit("close");
        }
    }

    receive(message: any) {
        this.emit("message", Buffer.from(typeof message === "string" ? message : JSON.stringify(message)));
    }
}

const silentLogger = {
    info: () => undefined,
    verbose: () => undefined,
    error: () => undefined,
    debug: () => undefined,
};

function createClient() {
    const sockets: FakeSocket[] = [];
    const settings: Record<string, any> = {[DeviceSettings.ipaddress]: "192.0.2.10"};
    const client = new SamsungClientImpl({
        // @ts-ignore
        device: new HomeyDeviceMock({logger: silentLogger}),
        // @ts-ignore
        config: {getSetting: (key: string) => settings[key], setSetting: async () => undefined},
        port: 8001,
        // @ts-ignore
        homeyIpUtil: undefined,
        logger: silentLogger,
    });
    // @ts-ignore
    client.createWebSocket = () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
    };
    return {client, sockets};
}

const tick = () => new Promise(resolve => setImmediate(resolve));

const outcome = (promise: Promise<any>, ms = 200) =>
    Promise.race([
        promise.then(
            (token: any) => `resolved: ${token}`,
            (err: any) => `rejected: ${err instanceof Error ? err.message : err}`,
        ),
        new Promise(resolve => setTimeout(() => resolve("pending"), ms)),
    ]);

describe("SamsungClientImpl.pair", function () {
    it("resolves with the token from the TV", async function () {
        const {client, sockets} = createClient();
        const result = client.pair();
        await tick();
        sockets[0].receive({event: "ms.channel.connect", data: {token: "12345678"}});
        expect(await outcome(result)).to.equal("resolved: 12345678");
        expect(sockets[0].closed).to.equal(true);
    });

    it("rejects when the TV answers without a token", async function () {
        const {client, sockets} = createClient();
        const result = client.pair();
        await tick();
        sockets[0].receive({event: "ms.channel.unauthorized"});
        expect(await outcome(result)).to.match(/^rejected/);
    });

    it("rejects when the TV closes the connection without a message", async function () {
        const {client, sockets} = createClient();
        const result = client.pair();
        await tick();
        sockets[0].close();
        expect(await outcome(result)).to.equal("rejected: connection closed");
    });

    it("rejects when the TV never answers", async function () {
        const {client, sockets} = createClient();
        (client as any).pairTimeout = 50;
        const result = client.pair();
        expect(await outcome(result)).to.equal("rejected: pairing timed out");
        expect(sockets[0].closed).to.equal(true);
    });

    it("rejects when the message is not JSON", async function () {
        const {client, sockets} = createClient();
        const result = client.pair();
        await tick();
        sockets[0].receive("not json");
        expect(await outcome(result)).to.equal("rejected: invalid message from the TV");
        expect(sockets[0].closed).to.equal(true);
    });

    it("rejects when the message is JSON null", async function () {
        const {client, sockets} = createClient();
        const result = client.pair();
        await tick();
        sockets[0].receive("null");
        expect(await outcome(result)).to.equal("rejected: invalid message from the TV");
    });

    it("rejects when the socket fails", async function () {
        const {client, sockets} = createClient();
        const result = client.pair();
        await tick();
        sockets[0].emit("error", new Error("connect ECONNREFUSED"));
        expect(await outcome(result)).to.equal("rejected: connect ECONNREFUSED");
        expect(sockets[0].closed).to.equal(true);
    });
});
