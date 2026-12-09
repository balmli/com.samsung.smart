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

function createDevice(pollInterval: any) {
    const scheduled: number[] = [];
    const device = Object.create(BaseDevice.prototype);
    device.logger = {
        error: () => undefined,
        info: () => undefined,
        verbose: () => undefined,
    };
    device.homey = {
        setTimeout: (callback: Function, ms: number) => {
            scheduled.push(ms);
            return {};
        },
        clearTimeout: () => undefined,
    };
    device.getSettings = () => ({poll_interval: pollInterval});
    device.getSetting = () => undefined;
    device.getCapabilityValue = () => false;
    device.getAvailable = () => true;
    device.isDeviceOnline = async () => false;
    return {device, scheduled};
}

describe("BaseDevice power-state polling interval", function () {
    for (const pollInterval of [1, 5, 9]) {
        it(`keeps polling every 10 seconds with a poll interval of ${pollInterval}`, async function () {
            const {device, scheduled} = createDevice(pollInterval);

            await device.doPowerStatePolling();
            expect(scheduled).to.eql([10000]);
        });
    }

    it("polls at the set interval from 10 seconds", async function () {
        const {device, scheduled} = createDevice(30);

        await device.doPowerStatePolling();
        expect(scheduled).to.eql([30000]);
    });

    it("stops polling with a poll interval of 0", async function () {
        const {device, scheduled} = createDevice(0);

        await device.doPowerStatePolling();
        expect(scheduled).to.eql([]);
    });

    it("stops at once when the setting changes from 10 to 0", function () {
        // Homey calls onSettings before the new value is saved, so the device still reads 10.
        const {device, scheduled} = createDevice(10);

        device.schedulePowerStatePolling(0);
        expect(scheduled).to.eql([]);
    });

    it("runs the first poll after the given delay", function () {
        const {device, scheduled} = createDevice(10);

        device.schedulePowerStatePolling(1);
        expect(scheduled).to.eql([1000]);
    });
});
