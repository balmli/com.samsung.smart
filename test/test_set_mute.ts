export {};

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

// Captures the volume_mute listener the device registers, and what it sends to the TV.
function createDevice({muted, upnp}: {muted: boolean; upnp?: "ok" | "fails"}) {
    const keys: string[] = [];
    const upnpMute: boolean[] = [];
    const upnpTried: boolean[] = [];
    const listeners = new Map<string, Function>();
    const device = Object.create(SamsungDevice.prototype);
    device.logger = {
        error: () => undefined,
        info: () => undefined,
        verbose: () => undefined,
    };
    device.registerCapabilityListener = (capability: string, listener: Function) => {
        listeners.set(capability, listener);
    };
    device.getCapabilityValue = (capability: string) => (capability === "volume_mute" ? muted : undefined);
    device.samsungClient = {
        sendKey: async (key: string) => {
            keys.push(key);
        },
    };
    device.upnpClient = {
        isServiceRegistered: () => upnp !== undefined,
        setMute: async (value: boolean) => {
            upnpTried.push(value);
            if (upnp === "fails") {
                throw new Error('UPnP command "SetMute" failed: 501 Action Failed');
            }
            upnpMute.push(value);
        },
    };
    device.registerCapListeners();
    return {mute: (value: boolean) => listeners.get("volume_mute")!(value, {}), keys, upnpMute, upnpTried};
}

describe("SamsungDevice volume_mute", function () {
    it("does not toggle when muting a TV that is already muted", async function () {
        const {mute, keys} = createDevice({muted: true});
        await mute(true);
        expect(keys).to.eql([]);
    });

    it("does not toggle when unmuting a TV that is not muted", async function () {
        const {mute, keys} = createDevice({muted: false});
        await mute(false);
        expect(keys).to.eql([]);
    });

    it("toggles with KEY_MUTE when the state differs and UPnP is not available", async function () {
        const {mute, keys} = createDevice({muted: false});
        await mute(true);
        expect(keys).to.eql(["KEY_MUTE"]);
    });

    it("sets the requested state with UPnP when available", async function () {
        const {mute, keys, upnpMute} = createDevice({muted: true, upnp: "ok"});
        await mute(true);
        expect(upnpMute).to.eql([true]);
        expect(keys).to.eql([]);
    });

    it("tries UPnP first and falls back to KEY_MUTE when UPnP rejects the request", async function () {
        const {mute, keys, upnpTried} = createDevice({muted: false, upnp: "fails"});
        await mute(true);
        expect(upnpTried).to.eql([true]);
        expect(keys).to.eql(["KEY_MUTE"]);
    });

    it("does not toggle when UPnP rejects the request and the TV is already in that state", async function () {
        const {mute, keys, upnpTried} = createDevice({muted: true, upnp: "fails"});
        await mute(true);
        expect(upnpTried).to.eql([true]);
        expect(keys).to.eql([]);
    });
});

describe("UPnPClient.setMute", function () {
    const {Logger} = require("../lib/Logger");
    const {SamsungConfigImpl} = require("../lib/SamsungConfig");
    const {UPnPClientImpl} = require("../lib/UPnPClient");

    it("rejects when the TV does not accept it, so the caller can fall back", async function () {
        const logger = new Logger({logFunc: () => {}, errorFunc: () => {}});
        const client = new UPnPClientImpl({config: new SamsungConfigImpl({logger}), logger});
        client.soapRequest = async () => {
            throw new Error('UPnP command "SetMute" failed: 501 Action Failed');
        };
        let error: any;
        await client.setMute(true).catch((err: any) => (error = err));
        expect(error?.message).to.equal('UPnP command "SetMute" failed: 501 Action Failed');
    });
});
