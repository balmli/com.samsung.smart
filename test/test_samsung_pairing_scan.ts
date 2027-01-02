export {};

const expect = require("chai").expect;

const Module = require("module");
const originalLoad = Module._load;
Module._load = function () {
    const [request] = arguments;
    if (request === "homey") {
        return {Driver: class {}};
    }
    return originalLoad.apply(this, arguments);
};
const SamsungDriver = require("../drivers/Samsung/driver");
Module._load = originalLoad;
const {UPnPClientImpl} = require("../lib/UPnPClient");

const tv = (id: string, name: string) => ({
    id,
    name,
    device: {modelName: "QE55Q80TAT", FrameTVSupport: "false", TokenAuthSupport: "true"},
});

// A pairing session with the driver's handlers, and getInfo answers per IP address.
function startPairing(answers: Record<string, any>) {
    const handlers = new Map<string, Function>();
    const views: string[] = [];
    const driver = Object.create(SamsungDriver.prototype);
    driver.log = () => undefined;
    driver.logger = {error: () => undefined, info: () => undefined, verbose: () => undefined};
    driver.homey = {
        __: (key: string) => key,
        setTimeout: () => ({}),
        clearTimeout: () => undefined,
    };
    driver.homeyIpUtil = {getHomeyIpAddress: async () => "192.0.2.30"};
    driver.config = {getSetting: () => undefined, setSetting: async () => undefined};
    driver.samsungClient = {
        getInfo: async (ipAddress: string, timeout?: number) => {
            const answer = answers[ipAddress];
            // A slow TV answers after 300 ms; a shorter timeout gives up first, like http.min does.
            if (answer && answer.slow) {
                await new Promise(resolve => setTimeout(resolve, Math.min(300, timeout ?? 2000)));
                if ((timeout ?? 2000) < 300) {
                    throw new Error("timeout");
                }
                return answer.slow;
            }
            return await answer;
        },
        modelClass: () => undefined,
    };
    const session: Record<string, any> = {
        setHandler: (event: string, handler: Function) => handlers.set(event, handler),
        showView: (view: string) => views.push(view),
        emit: () => undefined,
    };
    driver.onPair(session);
    return {handlers, views, driver, session};
}

describe("Samsung pairing", function () {
    // No SSDP multicast from tests: an active search keeps the test process running.
    const search = UPnPClientImpl.prototype.search;
    before(function () {
        UPnPClientImpl.prototype.search = async () => undefined;
    });
    after(function () {
        UPnPClientImpl.prototype.search = search;
    });

    it("keeps searching after a device that answers port 8001 without a device object", async function () {
        const {handlers} = startPairing({
            "192.0.2.20": {},
            "192.0.2.21": {name: "Some web service", version: "1"},
            "192.0.2.40": tv("uuid:tv-a", "Living room"),
        });

        const devices = await handlers.get("list_devices")!({});
        expect(devices.map((d: any) => d.data.id)).to.eql(["uuid:tv-a"]);
    });

    it("returns the TV at the typed address, not one found earlier", async function () {
        const {handlers} = startPairing({
            "192.0.2.40": tv("uuid:tv-a", "Living room"),
            "192.0.2.50": tv("uuid:tv-b", "Bedroom"),
        });

        await handlers.get("list_devices")!({});
        const device = await handlers.get("ip_address_entered")!({ipaddress: "192.0.2.50"});
        expect(device.data.id).to.equal("uuid:tv-b");
        expect(device.settings.ipaddress).to.equal("192.0.2.50");
    });

    it("returns a typed TV that the search did not find", async function () {
        const {handlers} = startPairing({
            "198.51.100.70": tv("uuid:tv-c", "Office"),
        });

        const device = await handlers.get("ip_address_entered")!({ipaddress: "198.51.100.70"});
        expect(device.data.id).to.equal("uuid:tv-c");
    });

    it("keeps searching when the info request throws for one address", async function () {
        const {handlers} = startPairing({
            "192.0.2.20": Promise.reject(new Error("boom")),
            "192.0.2.40": tv("uuid:tv-a", "Living room"),
        });

        const devices = await handlers.get("list_devices")!({});
        expect(devices.map((d: any) => d.data.id)).to.eql(["uuid:tv-a"]);
    });

    it("reports no TV when the typed address is not a TV, even if others were found", async function () {
        // The typed address is outside the searched network, so the search itself works on old code too.
        const {handlers} = startPairing({
            "192.0.2.40": tv("uuid:tv-a", "Living room"),
            "198.51.100.60": {},
        });

        await handlers.get("list_devices")!({});
        let error: any;
        await handlers.get("ip_address_entered")!({ipaddress: "198.51.100.60"}).catch((err: any) => (error = err));
        expect(error?.message).to.equal("pair.no_tvs_on_ip");
    });

    it("finds a TV at a typed address that takes 300 ms to answer", async function () {
        const {handlers} = startPairing({
            "198.51.100.80": {slow: tv("uuid:tv-slow", "Slow TV")},
        });

        const device = await handlers.get("ip_address_entered")!({ipaddress: "198.51.100.80"});
        expect(device.data.id).to.equal("uuid:tv-slow");
    });

    it("the scan keeps its short timeout", async function () {
        const {handlers, driver} = startPairing({});
        const timeouts = new Set<number | undefined>();
        driver.samsungClient.getInfo = async (ipAddress: string, timeout?: number) => {
            timeouts.add(timeout);
            return {};
        };
        await handlers.get("list_devices")!({});
        expect([...timeouts]).to.eql([100]);
    });

    describe("when the pairing window is closed", function () {
        // Homey rejects calls on a closed pairing session.
        const notFound = () => Promise.reject(new Error("Not Found: PairSession with ID test"));
        let unhandled: any[];
        let mochaListeners: any[];
        const onUnhandled = (err: any) => unhandled.push(err);

        beforeEach(function () {
            unhandled = [];
            mochaListeners = process.listeners("unhandledRejection");
            process.removeAllListeners("unhandledRejection");
            process.on("unhandledRejection", onUnhandled);
        });
        afterEach(function () {
            process.removeListener("unhandledRejection", onUnhandled);
            mochaListeners.forEach(listener => process.on("unhandledRejection", listener));
        });
        // Unhandled rejections are reported after the microtasks are done.
        const settle = () => new Promise(resolve => setImmediate(resolve));

        it("does not show the IP address view when closed during the search", async function () {
            const {handlers, views, driver} = startPairing({});
            driver.samsungClient.getInfo = async () => {
                await handlers.get("disconnect")!();
                return {};
            };

            await handlers.get("list_devices")!({});
            expect(views).to.eql([]);
        });

        it("does not send found TVs when closed while a TV is answering", async function () {
            const {handlers, session, driver} = startPairing({});
            let emitted = 0;
            session.emit = () => {
                emitted++;
            };
            driver.samsungClient.getInfo = async () => {
                await handlers.get("disconnect")!();
                return tv("uuid:tv-a", "Living room");
            };

            await handlers.get("list_devices")!({});
            expect(emitted).to.equal(0);
        });

        it("handles a rejected showView", async function () {
            const {handlers, session} = startPairing({});
            session.showView = notFound;

            await handlers.get("list_devices")!({});
            await settle();
            expect(unhandled).to.eql([]);
        });

        it("handles a rejected list_devices event", async function () {
            const {handlers, session} = startPairing({"192.0.2.40": tv("uuid:tv-a", "Living room")});
            session.emit = notFound;

            const devices = await handlers.get("list_devices")!({});
            await settle();
            expect(unhandled).to.eql([]);
            expect(devices.map((d: any) => d.data.id)).to.eql(["uuid:tv-a"]);
        });
    });

    it("shows the IP address view when the search times out without finding a TV", async function () {
        const {handlers, views, driver} = startPairing({});
        let asked = 0;
        let onTimeout: Function = () => undefined;
        driver.homey.setTimeout = (callback: Function) => {
            onTimeout = callback;
            return {};
        };
        driver.samsungClient.getInfo = async () => {
            asked++;
            onTimeout();
            return {};
        };

        await handlers.get("list_devices")!({});
        expect(asked).to.equal(1);
        expect(views).to.eql(["ip_address"]);
    });
});
