const expect = require("chai").expect;

import {appCodes} from "../lib/apps";
import {createSamsungClient} from "./test_create_samsung_client";

describe("App list per TV", function () {
    const installed = {appId: "only.on.tv.a", name: "Only on TV A"};

    it("apps found on one TV are not listed for another TV", function () {
        const tvA = createSamsungClient();
        const tvB = createSamsungClient();
        const appCount = appCodes.length;

        tvA.mergeApps([installed]);

        expect(tvA.getApps().map((a: any) => a.appId)).to.include(installed.appId);
        expect(tvB.getApps().map((a: any) => a.appId)).to.not.include(installed.appId);
        expect(appCodes).to.have.length(appCount);
    });

    it("an app found on one TV can only be launched by id on that TV", function () {
        const tvA = createSamsungClient();
        const tvB = createSamsungClient();

        tvA.mergeApps([installed]);

        expect(tvA.findApp(installed.appId).name).to.equal(installed.name);
        expect(() => tvB.findApp(installed.appId)).to.throw("errors.app_request_404");
    });
});
