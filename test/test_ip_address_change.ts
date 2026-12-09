export {};

import http from "http";
import {EventEmitter} from "events";
import {AddressInfo} from "net";

const expect = require("chai").expect;

const Module = require("module");
const originalLoad = Module._load;
Module._load = function () {
    const [request] = arguments;
    if (request === "homey") {
        return {Device: class {}};
    }
    return originalLoad.apply(this, arguments);
};
const SamsungDevice = require("../drivers/Samsung/device");
Module._load = originalLoad;

import {Logger} from "../lib/Logger";
import {SamsungConfigImpl} from "../lib/SamsungConfig";
import {DeviceSettings} from "../lib/types";
import {UPnPClientImpl} from "../lib/UPnPClient";
import {SamsungClientImpl} from "../drivers/Samsung/SamsungClient";
import {HomeyDeviceMock} from "./HomeyDevice";

const logger = new Logger({logFunc: () => {}, errorFunc: () => {}});
const ST = "urn:schemas-upnp-org:service:RenderingControl:1";

const description = (controlURL: string) => `<?xml version="1.0"?>
<root><device><serviceList>
<service><serviceType>urn:schemas-upnp-org:service:ConnectionManager:1</serviceType><controlURL>/cm</controlURL></service>
<service><serviceType>${ST}</serviceType><controlURL>${controlURL}</controlURL></service>
</serviceList></device></root>`;

const ssdpAnswer = (location: string) => `HTTP/1.1 200 OK\r\nLOCATION: ${location}\r\nST: ${ST}\r\n\r\n`;

describe("UPnPClient after the TV moves", function () {
    let server: http.Server;
    let base: string;

    before(async function () {
        server = http.createServer((req, res) => {
            res.end(description(req.url === "/new.xml" ? "/new_control" : "/old_control"));
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    after(function () {
        server.close();
    });

    const createClient = () => {
        const config = new SamsungConfigImpl({logger});
        config.setSetting(DeviceSettings.ipaddress, "192.0.2.10");
        return new UPnPClientImpl({config, logger});
    };
    const answer = (client: any, location: string) => client._onResponse(ssdpAnswer(location), {address: "192.0.2.10"});

    it("follows a search answer with a new location", async function () {
        const client = createClient();
        await answer(client, `${base}/old.xml`);
        expect(client._services.get(ST).controlURL).to.equal("/old_control");

        await answer(client, `${base}/new.xml`);
        expect(client._services.get(ST).location).to.equal(`${base}/new.xml`);
        expect(client._services.get(ST).controlURL).to.equal("/new_control");
    });

    it("keeps the found service when the new location cannot be read", async function () {
        const client = createClient();
        await answer(client, `${base}/old.xml`);
        await answer(client, "http://127.0.0.1:1/unreachable.xml");
        expect(client._services.get(ST).controlURL).to.equal("/old_control");
    });

    it("a moved service is not paused by failures at the old address", async function () {
        const client = createClient();
        await answer(client, `${base}/old.xml`);
        client._stateReadFailures = 6;
        client._stateReadPausedUntil = Date.now() + 60000;
        await answer(client, `${base}/new.xml`);
        expect(client.isStateReadPaused()).to.equal(false);
        expect(client._stateReadFailures).to.equal(0);
    });

    it("reset forgets the service and searches again at once", async function () {
        const client = createClient();
        let searches = 0;
        client._ssdpClient.search = () => {
            searches++;
        };
        await client.search();
        await answer(client, `${base}/old.xml`);
        client._stateReadPausedUntil = Date.now() + 60000;
        client.reset();
        expect(client._services.size).to.equal(0);
        expect(client.isStateReadPaused()).to.equal(false);
        await client.search();
        expect(searches).to.equal(2);
    });
});

class FakeSocket extends EventEmitter {
    closed = false;
    close() {
        this.closed = true;
        setImmediate(() => this.emit("close"));
    }
}

describe("SamsungClientImpl.closeConnection", function () {
    const createClient = () => {
        const device = new HomeyDeviceMock({logger});
        return new SamsungClientImpl({
            // @ts-ignore
            device,
            config: new SamsungConfigImpl({logger}),
            port: 8001,
            // @ts-ignore
            homeyIpUtil: undefined,
            logger,
        });
    };

    it("closes the open socket and stops its idle timer; the close event clears it", async function () {
        const client = createClient();
        const old = new FakeSocket();
        old.on("close", () => {
            client.socket = null;
        });
        client.socket = old;
        client._addSocketTimeout();

        client.closeConnection();
        expect(old.closed).to.equal(true);
        expect(client.socketTimeout).to.equal(undefined);
        await new Promise(resolve => setImmediate(resolve));
        expect(client.socket).to.equal(null);
    });

    it("a command fails cleanly when the connection is closed right after connecting", async function () {
        const client = createClient();
        // @ts-ignore
        client._connection = async () => {
            client.socket = null;
            return true;
        };
        let error: any;
        await client.sendKey("KEY_MUTE").catch((err: any) => (error = err));
        expect(error).to.equal("errors.conn.readystate_not_open");
    });
});

describe("SamsungDevice.onSettings", function () {
    function createDevice() {
        const calls: string[] = [];
        const device = Object.create(SamsungDevice.prototype);
        device.logger = {error: () => undefined, info: () => undefined, verbose: () => undefined};
        device.homey = {setTimeout: () => ({})};
        device.samsungClient = {closeConnection: () => calls.push("closeConnection")};
        device.upnpClient = {reset: () => calls.push("upnp.reset")};
        device.checkIPAddress = async () => undefined;
        device.updateMacAddress = async () => undefined;
        return {device, calls};
    }

    it("closes the connection and resets UPnP when the IP address changes", async function () {
        const {device, calls} = createDevice();
        await device.onSettings({oldSettings: {}, newSettings: {ipaddress: "192.0.2.20"}, changedKeys: ["ipaddress"]});
        expect(calls).to.have.members(["closeConnection", "upnp.reset"]);
    });

    it("closes the connection when Secure connection changes", async function () {
        const {device, calls} = createDevice();
        await device.onSettings({oldSettings: {}, newSettings: {tokenAuthSupport: true}, changedKeys: ["tokenAuthSupport"]});
        expect(calls).to.eql(["closeConnection"]);
    });
});
