import http from "http";
import {AddressInfo} from "net";

const expect = require("chai").expect;

import {Logger} from "../lib/Logger";
import {SamsungConfigImpl} from "../lib/SamsungConfig";
import {UPnPClientImpl} from "../lib/UPnPClient";

const logger = new Logger({
    logFunc: () => {},
    errorFunc: () => {},
});

const ST_RENDERINGCONTROL = "urn:schemas-upnp-org:service:RenderingControl:1";

const pendingOrSettled = (promise: Promise<any>, ms: number) =>
    Promise.race([promise.then(() => "settled", () => "settled"), new Promise(resolve => setTimeout(() => resolve("pending"), ms))]);

describe("UPnPClient request timeout", function () {
    let server: http.Server;
    let url: string;
    let requests = 0;

    before(async function () {
        // Accepts the SOAP request and never answers, like a TV that powers off mid-request.
        server = http.createServer(() => {
            requests++;
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    after(function () {
        server.closeAllConnections();
        server.close();
    });

    const createClient = () => {
        const client = new UPnPClientImpl({config: new SamsungConfigImpl({logger}), logger});
        client._services.set(ST_RENDERINGCONTROL, {url, controlURL: "/smp_21_", serviceType: ST_RENDERINGCONTROL});
        client.requestTimeout = 200;
        return client;
    };

    it("getVolume settles when the TV never answers", async function () {
        const before = requests;
        expect(await pendingOrSettled(createClient().getVolume(), 1000)).to.equal("settled");
        expect(requests).to.equal(before + 1);
    });

    it("getMute settles when the TV never answers", async function () {
        expect(await pendingOrSettled(createClient().getMute(), 1000)).to.equal("settled");
    });

    it("setVolume settles when the TV never answers", async function () {
        expect(await pendingOrSettled(createClient().setVolume(10), 1000)).to.equal("settled");
    });
});
