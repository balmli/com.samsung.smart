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

function createDevice() {
    const state: any = {held: [], capabilities: new Map(), timers: 0};
    const device = Object.create(SamsungDevice.prototype);
    device.logger = {
        error: () => undefined,
        info: () => undefined,
        verbose: () => undefined,
    };
    device.homey = {
        __: (key: string) => key,
        setTimeout: () => {
            state.timers++;
            return state.timers;
        },
        clearTimeout: () => undefined,
    };
    device.getSetting = () => undefined;
    device.setCapabilityValue = async function () {
        const [capability, value] = arguments;
        state.capabilities.set(capability, value);
    };
    device.samsungClient = {
        holdKey: async (key: string, ms: number) => {
            state.held.push({key, ms});
        },
    };
    return {device, state};
}

describe("SamsungDevice.turnOffHoldingPower", function () {
    it("holds KEY_POWER for the given number of seconds and starts a power-off transition", async function () {
        const {device, state} = createDevice();

        await device.turnOffHoldingPower(3);

        expect(state.held).to.deep.equal([{key: "KEY_POWER", ms: 3000}]);
        expect(device.turning_onoff_process).to.equal(false);
        expect(state.capabilities.get("onoff")).to.equal(false);
    });

    it("accepts fractions of a second", async function () {
        const {device, state} = createDevice();

        await device.turnOffHoldingPower(2.5);

        expect(state.held).to.deep.equal([{key: "KEY_POWER", ms: 2500}]);
    });

    for (const seconds of [0, 0.5, 10.5, NaN, undefined]) {
        it(`rejects a hold of ${seconds} seconds`, async function () {
            const {device, state} = createDevice();

            let error: any;
            await device.turnOffHoldingPower(seconds).catch((err: any) => (error = err));

            expect(String(error)).to.contain("errors.invalid_hold_seconds");
            expect(state.held).to.have.length(0);
            expect(device.turning_onoff_process).to.equal(undefined);
        });
    }

    it("rejects while a power transition is in progress", async function () {
        const {device, state} = createDevice();
        device.turning_onoff_process = true;

        let error: any;
        await device.turnOffHoldingPower(3).catch((err: any) => (error = err));

        expect(String(error)).to.contain("errors.onoff.on_in_progress");
        expect(state.held).to.have.length(0);
    });

    it("ends the transition when sending fails", async function () {
        const {device} = createDevice();
        device.samsungClient.holdKey = async () => {
            throw new Error("send failed");
        };

        let error: any;
        await device.turnOffHoldingPower(3).catch((err: any) => (error = err));

        expect(String(error)).to.contain("send failed");
        expect(device.turning_onoff_process).to.equal(undefined);
    });
});
