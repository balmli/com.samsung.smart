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
const {DeviceSettings} = require("../lib/types");

function createDevice(answers: any[], stored: Record<string, any> = {}) {
    const settings = new Map<string, any>(Object.entries(stored));
    const writes: string[] = [];
    let requests = 0;
    const device = Object.create(BaseDevice.prototype);
    device.logger = {
        error: () => undefined,
        info: () => undefined,
        verbose: () => undefined,
    };
    device.getSetting = (key: string) => settings.get(key);
    device.config = {
        setSetting: async (key: string, value: any) => {
            writes.push(`${key}=${value}`);
            settings.set(key, value);
        },
    };
    device.samsungClient = {
        getInfo: async () => {
            const answer = answers[requests++];
            if (answer instanceof Error) {
                throw answer;
            }
            return answer;
        },
    };
    return {device, settings, writes, requests: () => requests};
}

const tvInfo = {name: "Samsung Q80", device: {modelName: "QE55Q80TAT"}};

describe("BaseDevice.shouldFetchModelName", function () {
    it("stores nothing when the info request fails, and stores the real values on the next try", async function () {
        const {device, settings} = createDevice([undefined, tvInfo], {[DeviceSettings.modelName]: "QE55Q80TAT"});

        await device.shouldFetchModelName();
        expect(settings.get(DeviceSettings.name)).to.equal(undefined);
        expect(settings.get(DeviceSettings.modelName)).to.equal("QE55Q80TAT");

        await device.shouldFetchModelName();
        expect(settings.get(DeviceSettings.name)).to.equal("Samsung Q80");
        expect(settings.get(DeviceSettings.modelName)).to.equal("QE55Q80TAT");
    });

    it("does not overwrite the model name stored during pairing", async function () {
        const {device, settings} = createDevice([{name: "TV"}], {[DeviceSettings.modelName]: "QE55Q80TAT"});

        await device.shouldFetchModelName();
        expect(settings.get(DeviceSettings.name)).to.equal("TV");
        expect(settings.get(DeviceSettings.modelName)).to.equal("QE55Q80TAT");
    });

    it("recovers devices that have placeholders from a failed request", async function () {
        const {device, settings} = createDevice([tvInfo], {
            [DeviceSettings.name]: "notset",
            [DeviceSettings.modelName]: "unknown",
        });

        await device.shouldFetchModelName();
        expect(settings.get(DeviceSettings.name)).to.equal("Samsung Q80");
        expect(settings.get(DeviceSettings.modelName)).to.equal("QE55Q80TAT");
    });

    it("asks a TV that answers without a name only once per app run, and stores no placeholder", async function () {
        const {device, settings, writes, requests} = createDevice([{device: {ModelName: "UE48H6400"}}, tvInfo]);

        await device.shouldFetchModelName();
        await device.shouldFetchModelName();
        expect(requests()).to.equal(1);
        expect(settings.get(DeviceSettings.name)).to.equal(undefined);
        expect(settings.get(DeviceSettings.modelName)).to.equal("UE48H6400");
        expect(writes).to.eql([`${DeviceSettings.modelName}=UE48H6400`]);
    });

    it("tries again after the info request throws", async function () {
        const {device, settings, writes} = createDevice([new Error("timeout"), tvInfo]);

        await device.shouldFetchModelName();
        expect(writes).to.eql([]);

        await device.shouldFetchModelName();
        expect(settings.get(DeviceSettings.name)).to.equal("Samsung Q80");
        expect(settings.get(DeviceSettings.modelName)).to.equal("QE55Q80TAT");
    });

    it("does not ask the TV when both values are known", async function () {
        const {device, requests} = createDevice([tvInfo], {
            [DeviceSettings.name]: "TV",
            [DeviceSettings.modelName]: "QE55Q80TAT",
        });

        await device.shouldFetchModelName();
        expect(requests()).to.equal(0);
    });
});
