const expect = require("chai").expect;

import {Logger} from "../lib/Logger";
import {SamsungConfigImpl} from "../lib/SamsungConfig";
import {INTERVAL_SSDP_SEARCH, INTERVAL_SSDP_SEARCH_RETRY, UPnPClientImpl} from "../lib/UPnPClient";

const logger = new Logger({
    logFunc: () => {},
    errorFunc: () => {},
});

const ST = 'urn:schemas-upnp-org:service:RenderingControl:1';

const createClient = () => {
    const client = new UPnPClientImpl({config: new SamsungConfigImpl({logger}), logger});
    let searches = 0;
    client._ssdpClient.search = () => {
        searches++;
    };
    return {client, searches: () => searches};
};

describe("UPnPClient search", function () {
    const realNow = Date.now;
    let now = 1_000_000;
    beforeEach(() => {
        now = 1_000_000;
        Date.now = () => now;
    });
    afterEach(() => {
        Date.now = realNow;
    });

    it("searches again after the retry interval while the service is not found", async function () {
        const {client, searches} = createClient();
        await client.search();
        now += INTERVAL_SSDP_SEARCH_RETRY - 1;
        await client.search();
        expect(searches()).to.eql(1);
        now += 2;
        await client.search();
        expect(searches()).to.eql(2);
    });

    it("searches only every hour once the service is found", async function () {
        const {client, searches} = createClient();
        await client.search();
        client._services.set(ST, {controlURL: '/upnp/control/RenderingControl1'});
        now += INTERVAL_SSDP_SEARCH_RETRY + 1;
        await client.search();
        expect(searches()).to.eql(1);
        now += INTERVAL_SSDP_SEARCH;
        await client.search();
        expect(searches()).to.eql(2);
    });
});
