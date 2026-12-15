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

function createDevice({smartThings, stInputSources}: {smartThings: boolean; stInputSources?: any}) {
    const keys: string[] = [];
    const stSources: string[] = [];
    const device = Object.create(SamsungDevice.prototype);
    device.logger = {error: () => undefined, info: () => undefined, verbose: () => undefined};
    device.homey = {__: (key: string, args: any) => `${key}: ${args?.input_source}`};
    device.getSettings = () =>
        smartThings ? {smartthings: true, smartthings_token: "token"} : {smartthings: false, smartthings_token: ""};
    device.samsungClient = {
        sendKey: async (key: string) => {
            keys.push(key);
        },
    };
    device.smartThingsClient = {
        getStInputSources: async () => stInputSources,
        setStInputSource: async (source: string) => {
            stSources.push(source);
        },
    };
    return {device, keys, stSources};
}

const ids = (results: any[]) => results.map(r => r.id);

describe("Set input source", function () {
    describe("autocomplete", function () {
        it("offers HDMI 1 to 4 and TV without SmartThings", async function () {
            const {device} = createDevice({smartThings: false});
            expect(ids(await device.onInputSourceAutocomplete("", {}))).to.eql([
                "KEY_HDMI1",
                "KEY_HDMI2",
                "KEY_HDMI3",
                "KEY_HDMI4",
                "KEY_TV",
            ]);
        });

        it("filters the fixed list by the query", async function () {
            const {device} = createDevice({smartThings: false});
            expect(ids(await device.onInputSourceAutocomplete("hdmi 3", {}))).to.eql(["KEY_HDMI3"]);
        });

        it("offers the SmartThings input sources when SmartThings returns them", async function () {
            const {device} = createDevice({smartThings: true, stInputSources: ["HDMI2", "digitalTv", "HDMI1"]});
            expect(ids(await device.onInputSourceAutocomplete("", {}))).to.eql(["digitalTv", "HDMI1", "HDMI2"]);
        });

        it("falls back to the fixed list when SmartThings returns nothing (expired token)", async function () {
            const {device} = createDevice({smartThings: true, stInputSources: []});
            expect(ids(await device.onInputSourceAutocomplete("", {}))).to.have.length(5);
        });
    });

    describe("run", function () {
        it("sends the key for a source from the fixed list", async function () {
            const {device, keys, stSources} = createDevice({smartThings: false});
            await device.setInputSource("KEY_HDMI2");
            expect(keys).to.eql(["KEY_HDMI2"]);
            expect(stSources).to.eql([]);
        });

        it("sends the key for a fixed-list source also when SmartThings is enabled", async function () {
            const {device, keys, stSources} = createDevice({smartThings: true});
            await device.setInputSource("KEY_TV");
            expect(keys).to.eql(["KEY_TV"]);
            expect(stSources).to.eql([]);
        });

        it("uses SmartThings for a SmartThings source while SmartThings is enabled", async function () {
            const {device, keys, stSources} = createDevice({smartThings: true});
            await device.setInputSource("HDMI1");
            expect(stSources).to.eql(["HDMI1"]);
            expect(keys).to.eql([]);
        });

        it("keeps existing Flows with a SmartThings source working without SmartThings", async function () {
            const {device, keys} = createDevice({smartThings: false});
            await device.setInputSource("HDMI3");
            await device.setInputSource("digitalTv");
            expect(keys).to.eql(["KEY_HDMI3", "KEY_TV"]);
        });

        it("fails with a clear error for a SmartThings source that has no key", async function () {
            const {device, keys} = createDevice({smartThings: false});
            const error = await device.setInputSource("displayPort").then(
                () => "resolved",
                (err: any) => err.message,
            );
            expect(error).to.equal("errors.input_source_unsupported: displayPort");
            expect(keys).to.eql([]);
        });
    });
});
