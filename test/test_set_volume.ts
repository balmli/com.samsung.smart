export {};

import http from "http";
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
const {BaseDevice} = require("../lib/BaseDevice");
Module._load = originalLoad;

import {Logger} from "../lib/Logger";
import {SamsungConfigImpl} from "../lib/SamsungConfig";
import {UPnPClientImpl} from "../lib/UPnPClient";
import {DeviceSettings} from "../lib/types";

const logger = new Logger({logFunc: () => {}, errorFunc: () => {}});
const ST_RENDERINGCONTROL = "urn:schemas-upnp-org:service:RenderingControl:1";

const rejection = (promise: Promise<any>) =>
    promise.then(
        () => "resolved",
        (err: any) => (err instanceof Error ? err.message : String(err)),
    );

describe("UPnPClient.setVolume", function () {
    let server: http.Server;
    let url: string;
    let status = 200;

    before(async function () {
        server = http.createServer((req, res) => {
            res.statusCode = status;
            res.end("<s:Envelope/>");
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    after(function () {
        server.close();
    });

    const createClient = (service?: any) => {
        const client = new UPnPClientImpl({config: new SamsungConfigImpl({logger}), logger});
        if (service) {
            client._services.set(ST_RENDERINGCONTROL, service);
        }
        return client;
    };
    const registered = () => ({url, controlURL: "/smp_21_", serviceType: ST_RENDERINGCONTROL});

    it("resolves when the TV accepts the volume", async function () {
        status = 200;
        expect(await rejection(createClient(registered()).setVolume(10))).to.equal("resolved");
    });

    it("rejects when the UPnP service has not been found", async function () {
        expect(await rejection(createClient().setVolume(10))).to.equal(`Missing service type: ${ST_RENDERINGCONTROL}`);
    });

    it("rejects while the service description is still being fetched", async function () {
        expect(await rejection(createClient({}).setVolume(10))).to.equal(`Missing service type: ${ST_RENDERINGCONTROL}`);
    });

    it("rejects when the TV answers an error", async function () {
        status = 500;
        expect(await rejection(createClient(registered()).setVolume(10))).to.match(/SetVolume" failed: 500/);
    });
});

describe("BaseDevice volume_set", function () {
    function createDevice(setVolume: (volume: number) => Promise<void>) {
        const listeners = new Map<string, Function>();
        const device = Object.create(BaseDevice.prototype);
        device.homey = {__: (key: string, args?: any) => (args ? `${key} ${JSON.stringify(args)}` : key)};
        device.registerCapabilityListener = (capability: string, listener: Function) => {
            listeners.set(capability, listener);
        };
        device.getSetting = (key: string) => (key === DeviceSettings.max_volume ? 50 : undefined);
        device.upnpClient = {setVolume};
        device.registerCapListeners();
        return (value: number) => listeners.get("volume_set")!(value, {});
    }

    it("sets the volume relative to the max volume setting", async function () {
        const volumes: number[] = [];
        const setVolume = createDevice(async volume => {
            volumes.push(volume);
        });
        await setVolume(0.5);
        expect(volumes).to.eql([25]);
    });

    it("fails with a translated message when UPnP is not available", async function () {
        const client = new UPnPClientImpl({config: new SamsungConfigImpl({logger}), logger});
        const setVolume = createDevice(volume => client.setVolume(volume));
        expect(await rejection(setVolume(0.5))).to.equal("errors.volume.not_available");
    });

    it("fails with a translated message when the TV rejects the volume", async function () {
        const setVolume = createDevice(async () => {
            throw new Error('UPnP command "SetVolume" failed: 500 Internal Server Error');
        });
        expect(await rejection(setVolume(0.5))).to.match(/^errors.volume.set_failed .*SetVolume.*500/);
    });
});
