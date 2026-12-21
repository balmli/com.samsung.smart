import {EventEmitter} from "events";
import {expect} from "chai";

import {DeviceSettings} from "../lib/types";
import {HomeyDeviceMock} from "./HomeyDevice";
import {SamsungClientImpl} from "../drivers/Samsung/SamsungClient";

class FakeSocket extends EventEmitter {
    readyState = 0;
    sent: any[] = [];
    closed = false;

    send(message: string, callback?: (err?: any) => void) {
        this.sent.push(JSON.parse(message));
        callback?.();
    }

    close() {
        if (!this.closed) {
            this.closed = true;
            this.readyState = 3;
            this.emit("close");
        }
    }

    receive(message: any) {
        this.emit("message", Buffer.from(JSON.stringify(message)));
    }

    connect() {
        this.readyState = 1;
        this.receive({event: "ms.channel.connect", data: {}});
    }
}

const silentLogger = {
    info: () => undefined,
    verbose: () => undefined,
    error: () => undefined,
    debug: () => undefined,
};

function createClient(overrides: Record<string, any> = {}) {
    const sockets: FakeSocket[] = [];
    const settings: Record<string, any> = {
        [DeviceSettings.ipaddress]: "192.0.2.10",
        [DeviceSettings.tokenAuthSupport]: true,
        [DeviceSettings.token]: "12345678",
        ...overrides,
    };
    const config = {
        getSetting: (key: string) => settings[key],
        setSetting: async () => undefined,
    };
    const device = new HomeyDeviceMock({logger: silentLogger});
    const client = new SamsungClientImpl({
        // @ts-ignore
        device,
        // @ts-ignore
        config,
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

// Settles with the outcome, or 'pending' if the promise has not settled within ms.
const outcome = (promise: Promise<any>, ms = 200) =>
    Promise.race([
        promise.then(
            () => "resolved",
            (err: any) => `rejected: ${err instanceof Error ? err.message : err}`,
        ),
        new Promise(resolve => setTimeout(() => resolve("pending"), ms)),
    ]);

describe("SamsungClientImpl connection", function () {
    it("sends a key after the TV accepts the connection", async function () {
        const {client, sockets} = createClient();
        const result = client.sendKey("KEY_MUTE");
        await tick();
        sockets[0].connect();
        expect(await outcome(result)).to.equal("resolved");
        expect(sockets[0].sent[0].params.DataOfCmd).to.equal("KEY_MUTE");
        sockets[0].close();
    });

    for (const [event, message] of [
        ["ms.channel.unauthorized", "errors.conn.unauthorized"],
        ["ms.channel.timeOut", "errors.conn.not_accepted"],
    ]) {
        it(`rejects when the TV answers ${event}, and the next key still works`, async function () {
            const {client, sockets} = createClient();
            const first = client.sendKey("KEY_MUTE");
            await tick();
            sockets[0].receive({event});
            expect(await outcome(first)).to.equal(`rejected: ${message}`);
            expect(sockets[0].closed).to.equal(true);

            const second = client.sendKey("KEY_MUTE");
            await tick();
            expect(sockets).to.have.length(2);
            sockets[1].connect();
            expect(await outcome(second)).to.equal("resolved");
            sockets[1].close();
        });
    }

    // ws reports the TV's close without a status code (1005) as an error.
    const close1005 = () => new RangeError("Invalid WebSocket frame: invalid status code 1005");

    for (const [name, overrides, message] of [
        ["secure connection is off", {[DeviceSettings.tokenAuthSupport]: false, [DeviceSettings.token]: undefined}, "errors.conn.token_missing"],
        ["secure connection is on but there is no token", {[DeviceSettings.token]: undefined}, "errors.conn.not_accepted"],
        ["the stored token is refused", {}, "errors.conn.token_error"],
    ] as [string, Record<string, any>, string][]) {
        it(`rejects a close with code 1005 when ${name}`, async function () {
            const {client, sockets} = createClient(overrides);
            const first = client.sendKey("KEY_MUTE");
            await tick();
            sockets[0].emit("error", close1005());
            expect(await outcome(first)).to.equal(`rejected: ${message}`);
            sockets[0].close();
        });
    }

    it("tells the user to accept Homey when the TV answers ms.channel.timeOut and then closes with 1005", async function () {
        const {client, sockets} = createClient({[DeviceSettings.token]: undefined});
        const first = client.sendKey("KEY_MUTE");
        await tick();
        sockets[0].receive({event: "ms.channel.timeOut"});
        sockets[0].emit("error", close1005());
        expect(await outcome(first)).to.equal("rejected: errors.conn.not_accepted");
        sockets[0].close();
    });

    it("rejects when the TV closes the connection before accepting it", async function () {
        const {client, sockets} = createClient();
        const first = client.sendKey("KEY_MUTE");
        await tick();
        sockets[0].close();
        expect(await outcome(first)).to.match(/^rejected: errors.conn.connection_closed/);

        const second = client.sendKey("KEY_MUTE");
        await tick();
        sockets[1].connect();
        expect(await outcome(second)).to.equal("resolved");
        sockets[1].close();
    });

    it("rejects when the TV never answers the connection", async function () {
        const {client, sockets} = createClient();
        (client as any).connectTimeout = 50;
        const first = client.sendKey("KEY_MUTE");
        expect(await outcome(first)).to.match(/^rejected: errors.conn.connection_timedout/);
        expect(sockets[0].closed).to.equal(true);

        // The queue moves on: the next key opens a new connection.
        const second = client.sendKey("KEY_MUTE");
        await tick();
        sockets[1].connect();
        expect(await outcome(second)).to.equal("resolved");
        sockets[1].close();
    });

    it("a key queued behind a refused connection is sent once the TV accepts", async function () {
        const {client, sockets} = createClient();
        const first = client.sendKey("KEY_MUTE");
        const second = client.sendKey("KEY_VOLUP");
        await tick();
        sockets[0].receive({event: "ms.channel.unauthorized"});
        expect(await outcome(first)).to.match(/^rejected/);
        await tick();
        sockets[1].connect();
        expect(await outcome(second)).to.equal("resolved");
        expect(sockets[1].sent[0].params.DataOfCmd).to.equal("KEY_VOLUP");
        sockets[1].close();
    });

    it("rejects when the socket fails while connecting", async function () {
        const {client, sockets} = createClient();
        const first = client.sendKey("KEY_MUTE");
        await tick();
        sockets[0].emit("error", Object.assign(new Error("connect ECONNREFUSED"), {code: "ECONNREFUSED"}));
        expect(await outcome(first)).to.match(/^rejected: errors.connection_refused/);
    });

    it("ignores messages that are not JSON", async function () {
        const {client, sockets} = createClient();
        const result = client.sendKey("KEY_MUTE");
        await tick();
        sockets[0].emit("message", Buffer.from("not json"));
        sockets[0].emit("message", Buffer.from("null"));
        sockets[0].connect();
        expect(await outcome(result)).to.equal("resolved");
        sockets[0].close();
    });
});

// ws waits up to 30 s for the TV to answer a close before it emits 'close'. Until then the socket is CLOSING.
describe("SamsungClientImpl while the old connection is closing", function () {
    const keepClosing = (socket: FakeSocket) => {
        socket.close = () => {
            socket.closed = true;
            socket.readyState = 2;
        };
    };

    it("closeConnection: the next key opens a new connection", async function () {
        const {client, sockets} = createClient();
        const first = client.sendKey("KEY_1");
        await tick();
        sockets[0].connect();
        expect(await outcome(first)).to.equal("resolved");

        keepClosing(sockets[0]);
        client.closeConnection();

        const second = client.sendKey("KEY_2");
        await tick();
        expect(sockets.length).to.equal(2);
        sockets[1].connect();
        expect(await outcome(second)).to.equal("resolved");
        expect(sockets[1].sent[0].params.DataOfCmd).to.equal("KEY_2");

        // The late close event of the old socket does not drop the new connection.
        sockets[0].emit("close");
        expect(client.socket).to.equal(sockets[1]);
        sockets[1].close();
    });

    it("idle timeout: the next key opens a new connection", async function () {
        const {client, sockets} = createClient();
        const first = client.sendKey("KEY_1");
        await tick();
        sockets[0].connect();
        expect(await outcome(first)).to.equal("resolved");

        keepClosing(sockets[0]);
        client._onSocketTimeout();

        const second = client.sendKey("KEY_2");
        await tick();
        expect(sockets.length).to.equal(2);
        sockets[1].connect();
        expect(await outcome(second)).to.equal("resolved");
        sockets[1].close();
    });

    it("a socket found CLOSING is not reused", async function () {
        const {client, sockets} = createClient();
        const first = client.sendKey("KEY_1");
        await tick();
        sockets[0].connect();
        expect(await outcome(first)).to.equal("resolved");

        sockets[0].readyState = 2;

        const second = client.sendKey("KEY_2");
        await tick();
        expect(sockets.length).to.equal(2);
        sockets[1].connect();
        expect(await outcome(second)).to.equal("resolved");
        sockets[1].close();
    });
});
