import {EventEmitter} from "events";
import {expect} from "chai";

import {DeviceSettings} from "../lib/types";
import {HomeyDeviceMock} from "./HomeyDevice";
import {SamsungClientImpl} from "../drivers/Samsung/SamsungClient";

class FakeSocket extends EventEmitter {
    sent: any[] = [];
    closed = false;

    send(message: string) {
        this.sent.push(JSON.parse(message));
    }

    close() {
        this.closed = true;
    }

    receive(message: any) {
        this.emit("message", Buffer.from(JSON.stringify(message)));
    }
}

const silentLogger = {
    info: () => undefined,
    verbose: () => undefined,
    error: () => undefined,
    debug: () => undefined,
};

function createClient(settings: Record<string, any>) {
    const sockets: {uri: string; socket: FakeSocket}[] = [];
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
    client.createWebSocket = (uri: string) => {
        const socket = new FakeSocket();
        sockets.push({uri, socket});
        return socket;
    };
    return {client, sockets};
}

const frameSettings = {
    [DeviceSettings.ipaddress]: "192.0.2.10",
    [DeviceSettings.frameTVSupport]: true,
    [DeviceSettings.tokenAuthSupport]: true,
    [DeviceSettings.token]: "12345678",
};

const tick = () => new Promise(resolve => setImmediate(resolve));

describe("SamsungClientImpl.artMode", function () {
    it("sends set_artmode_status on the art-app channel after the channel is ready", async function () {
        const {client, sockets} = createClient(frameSettings);

        const result = client.artMode(true);
        await tick();

        expect(sockets).to.have.length(1);
        const {uri, socket} = sockets[0];
        expect(uri).to.equal(
            "wss://192.0.2.10:8002/api/v2/channels/com.samsung.art-app?name=aG9tZXk=&token=12345678",
        );

        socket.receive({event: "ms.channel.connect", data: {}});
        expect(socket.sent).to.have.length(0);
        socket.receive({event: "ms.channel.ready", data: {}});
        expect(socket.sent).to.have.length(1);

        const sent = socket.sent[0];
        expect(sent.method).to.equal("ms.channel.emit");
        expect(sent.params.event).to.equal("art_app_request");
        expect(sent.params.to).to.equal("host");
        const data = JSON.parse(sent.params.data);
        expect(data.request).to.equal("set_artmode_status");
        expect(data.value).to.equal("on");
        expect(data.id).to.be.a("string").and.not.be.empty;
        expect(data.request_id).to.equal(data.id);

        socket.receive({
            event: "d2d_service_message",
            data: JSON.stringify({event: "some_other_event", request_id: "another-request"}),
        });
        socket.receive({
            event: "d2d_service_message",
            data: JSON.stringify({event: "set_artmode_status", value: "on", request_id: data.id}),
        });

        await result;
        expect(socket.closed).to.equal(true);
    });

    it("sends off and uses the unsecured port without a token", async function () {
        const {client, sockets} = createClient({
            [DeviceSettings.ipaddress]: "192.0.2.10",
            [DeviceSettings.frameTVSupport]: true,
            [DeviceSettings.tokenAuthSupport]: false,
        });

        const result = client.artMode(false);
        await tick();
        const {uri, socket} = sockets[0];
        expect(uri).to.equal("ws://192.0.2.10:8001/api/v2/channels/com.samsung.art-app?name=aG9tZXk=");

        socket.receive({event: "ms.channel.ready", data: {}});
        const data = JSON.parse(socket.sent[0].params.data);
        expect(data.value).to.equal("off");
        socket.receive({
            event: "d2d_service_message",
            data: JSON.stringify({event: "set_artmode_status", value: "off", id: data.id}),
        });
        await result;
    });

    it("rejects when the TV answers with an error", async function () {
        const {client, sockets} = createClient(frameSettings);

        const result = client.artMode(true);
        await tick();
        const {socket} = sockets[0];
        socket.receive({event: "ms.channel.ready", data: {}});
        const data = JSON.parse(socket.sent[0].params.data);
        socket.receive({
            event: "d2d_service_message",
            data: JSON.stringify({event: "error", error_code: "-1", request_id: data.id}),
        });

        let error: any;
        await result.catch(err => (error = err));
        expect(String(error)).to.contain("errors.frame.art_mode_failed");
        expect(socket.closed).to.equal(true);
    });

    it("rejects when the TV does not answer in time", async function () {
        const {client, sockets} = createClient(frameSettings);
        // @ts-ignore
        client.artRequestTimeout = 10;

        let error: any;
        await client.artMode(true).catch(err => (error = err));
        expect(String(error)).to.contain("errors.frame.art_mode_timeout");
        expect(sockets[0].socket.closed).to.equal(true);
    });

    it("rejects when the connection fails", async function () {
        const {client, sockets} = createClient(frameSettings);

        const result = client.artMode(true);
        await tick();
        sockets[0].socket.emit("error", new Error("connect ECONNREFUSED"));

        let error: any;
        await result.catch(err => (error = err));
        expect(String(error)).to.contain("errors.frame.art_mode_failed");
    });

    it("requires Frame TV support", async function () {
        const {client, sockets} = createClient({...frameSettings, [DeviceSettings.frameTVSupport]: false});

        let error: any;
        await client.artMode(true).catch(err => (error = err));
        expect(String(error)).to.contain("errors.frame_is_not_supported");
        expect(sockets).to.have.length(0);
    });
});
