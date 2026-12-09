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
const {BaseDevice} = require("../lib/BaseDevice");
Module._load = originalLoad;

// BaseDevice.turnOnOff is used by the retained SamsungEncrypted and SamsungLegacy drivers.
function createDevice(client: any) {
    const device = Object.create(BaseDevice.prototype);
    device.logger = {
        error: () => undefined,
        info: () => undefined,
        verbose: () => undefined,
    };
    device.homey = {
        __: (key: string) => key,
        setTimeout: () => ({}),
        clearTimeout: () => undefined,
    };
    device.samsungClient = client;
    return device;
}

describe("BaseDevice.turnOnOff", function () {
    it("ends the transition when turning off fails, so the next attempt is not 'in progress'", async function () {
        let calls = 0;
        const device = createDevice({
            turnOff: async () => {
                calls++;
                throw new Error("Connection to TV is refused");
            },
        });

        let error: any;
        await device.turnOnOff(false).catch((err: any) => (error = err));
        expect(error.message).to.equal("Connection to TV is refused");
        expect(device.turning_onoff_process).to.equal(undefined);

        error = undefined;
        await device.turnOnOff(false).catch((err: any) => (error = err));
        expect(error.message).to.equal("Connection to TV is refused");
        expect(calls).to.equal(2);
    });

    it("ends the transition when waking the TV fails", async function () {
        const device = createDevice({
            wake: async () => {
                throw new Error("errors.missing_mac_address");
            },
        });

        await device.turnOnOff(true).catch(() => undefined);
        expect(device.turning_onoff_process).to.equal(undefined);
        expect(device.onOffPollingTimeout).to.equal(undefined);
        expect(device.onOffCheckTimeout).to.equal(undefined);
    });

    it("keeps the transition while a successful command waits for the TV", async function () {
        const device = createDevice({turnOff: async () => undefined});

        await device.turnOnOff(false);
        expect(device.turning_onoff_process).to.equal(false);
    });
});
