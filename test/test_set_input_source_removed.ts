import fs from "fs";
import path from "path";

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

const root = path.join(__dirname, "..");
const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));

// Every setting, including the ones inside groups.
const flatten = (settings: any[]): any[] =>
    settings.flatMap(setting => (Array.isArray(setting.children) ? flatten(setting.children) : [setting]));

function createDevice() {
    const device = Object.create(SamsungDevice.prototype);
    device.homey = {__: (key: string) => key};
    return device;
}

describe("Set input source without SmartThings", function () {
    it("keeps the card for existing Flows, but hides it for new ones", function () {
        const card = readJson("app.json").flow.actions.find((action: any) => action.id === "set_input_source");
        expect(card, "set_input_source card").to.exist;
        expect(card.deprecated).to.equal(true);
        expect(card.args.map((arg: any) => arg.name)).to.deep.equal(["device", "input_source"]);
    });

    it("has no SmartThings settings", function () {
        const app = readJson("app.json");
        for (const driver of app.drivers) {
            const ids = flatten(driver.settings || []).map((setting: any) => setting.id);
            expect(ids, driver.id).to.not.include.members(["smartthings", "smartthings_token"]);
        }
    });

    it("fails with an error that says what to use instead", async function () {
        const error = await createDevice()
            .setInputSource("HDMI1")
            .then(
                () => undefined,
                (err: Error) => err,
            );
        expect(error).to.be.instanceOf(Error);
        expect(error.message).to.equal("errors.input_source_removed");
    });

    it("the error names keys that the app can send", function () {
        const message = readJson("locales/en.json").errors.input_source_removed;
        expect(message).to.contain("KEY_HDMI").and.to.contain("KEY_SOURCE");
        const {keycodes} = require("../lib/keys");
        const ids = keycodes.map((key: any) => key.id);
        expect(ids).to.include.members(["KEY_HDMI", "KEY_SOURCE"]);
    });

    it("offers no input sources", async function () {
        expect(await createDevice().onInputSourceAutocomplete("", {})).to.deep.equal([]);
    });
});
