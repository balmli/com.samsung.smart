import fs from "fs";
import path from "path";

const expect = require("chai").expect;

const root = path.join(__dirname, "..");
const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));

// Every setting, including the ones inside groups.
const flatten = (settings: any[]): any[] =>
    settings.flatMap(setting => (Array.isArray(setting.children) ? flatten(setting.children) : [setting]));

const checkNumberSetting = (where: string, setting: any) => {
    for (const key of Object.keys(setting)) {
        expect(key, `${where}: key "${key}"`).to.match(/^[A-Za-z]+$/);
    }
    expect(setting.min, `${where}: min`).to.be.a("number");
    expect(setting.max, `${where}: max`).to.be.a("number");
    expect(setting.max, `${where}: max`).to.be.greaterThan(setting.min);
};

describe("Settings manifest", function () {
    it("shared number settings have a min and a max", function () {
        const dir = ".homeycompose/drivers/settings";
        const settings = fs
            .readdirSync(path.join(root, dir))
            .filter(file => file.endsWith(".json"))
            .map(file => readJson(`${dir}/${file}`));
        const numbers = settings.filter(setting => setting.type === "number");
        expect(numbers.map(setting => setting.id)).to.include.members(["delay_keys", "delay_channel_keys", "poll_interval"]);
        for (const setting of numbers) {
            checkNumberSetting(`${dir}/${setting.id}.json`, setting);
        }
    });

    it("number settings in the generated app.json have a min and a max", function () {
        const app = readJson("app.json");
        let checked = 0;
        for (const driver of app.drivers) {
            for (const setting of flatten(driver.settings || [])) {
                if (setting.type === "number") {
                    checkNumberSetting(`app.json ${driver.id}.${setting.id}`, setting);
                    checked++;
                }
            }
        }
        expect(checked).to.be.greaterThan(0);
    });
});
