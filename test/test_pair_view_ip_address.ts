import fs from "fs";
import path from "path";
import vm from "vm";

const expect = require("chai").expect;

// Runs the inline script of the pairing view with a fake Homey and DOM, and presses Submit.
async function submitIpAddress({driver = "Samsung", emitError, emitResult, createDevice}: {driver?: string; emitError?: any; emitResult?: any; createDevice: () => Promise<any>}) {
    const html = fs.readFileSync(path.join(__dirname, `../drivers/${driver}/pair/ip_address.html`), "utf8");
    const script = html.match(/<script type="text\/javascript">([\s\S]*?)<\/script>/)![1];
    const alerts: any[] = [];
    let done = false;
    const submit: any = {};
    const Homey = {
        __: (key: string) => key,
        setTitle: () => undefined,
        showLoadingOverlay: () => undefined,
        hideLoadingOverlay: () => undefined,
        emit: (event: string, data: any, callback: Function) => callback(emitError ?? null, emitResult),
        createDevice,
        done: () => (done = true),
        alert: (...args: any[]) => alerts.push(args[0]),
    };
    const document = {
        getElementById: (id: string) => (id === "submit" ? submit : {value: "192.0.2.10"}),
    };
    vm.runInNewContext(script, {Homey, document});
    submit.onclick({preventDefault: () => undefined});
    await new Promise(resolve => setImmediate(resolve));
    return {alerts, done: () => done};
}

describe("Samsung pairing view: enter IP address", function () {
    it("shows why the TV could not be added", async function () {
        const error = new Error("This device has already been added");
        const {alerts, done} = await submitIpAddress({
            emitResult: {name: "TV", data: {id: "x"}},
            createDevice: () => Promise.reject(error),
        });
        expect(alerts).to.eql([error]);
        expect(done()).to.equal(false);
    });

    it("finishes when the TV is added", async function () {
        const {alerts, done} = await submitIpAddress({
            emitResult: {name: "TV", data: {id: "x"}},
            createDevice: () => Promise.resolve({}),
        });
        expect(alerts).to.eql([]);
        expect(done()).to.equal(true);
    });

    it("shows the error from the IP address check", async function () {
        const {alerts} = await submitIpAddress({
            emitError: "pair.no_tvs_on_ip",
            createDevice: () => Promise.resolve({}),
        });
        expect(alerts).to.eql(["pair.no_tvs_on_ip"]);
    });
});

describe("Samsung Legacy pairing view: enter IP address", function () {
    it("shows why the TV could not be added", async function () {
        const error = new Error("This device has already been added");
        const {alerts, done} = await submitIpAddress({
            driver: "SamsungLegacy",
            emitResult: {name: "TV", data: {id: "x"}},
            createDevice: () => Promise.reject(error),
        });
        expect(alerts).to.eql([error]);
        expect(done()).to.equal(false);
    });
});
