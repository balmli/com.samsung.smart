import http from "http";
import {AddressInfo} from "net";

const expect = require("chai").expect;

import {createSamsungClient} from "./test_create_samsung_client";

describe("Application launch request headers", function () {
    let server: http.Server;
    let base: string;
    const received: {method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string}[] = [];

    before(async function () {
        server = http.createServer((req, res) => {
            let body = "";
            req.on("data", chunk => (body += chunk));
            req.on("end", () => {
                received.push({method: req.method, url: req.url, headers: req.headers, body});
                res.statusCode = 201;
                res.end();
            });
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    after(function () {
        server.close();
    });

    beforeEach(function () {
        received.length = 0;
    });

    it("sends DIAL launch data (YouTube video) as text/plain", async function () {
        const client = createSamsungClient();
        await client._applicationCmd(`${base}/ws/apps/YouTube`, "YouTube", "post", false, "v=dQw4w9WgXcQ");

        expect(received).to.have.length(1);
        expect(received[0].method).to.equal("POST");
        expect(received[0].headers["content-type"]).to.equal('text/plain; charset="utf-8"');
        expect(received[0].headers["content-length"]).to.equal("13");
        expect(received[0].body).to.equal("v=dQw4w9WgXcQ");
    });
});
