const expect = require("chai").expect;

import {customAppIdResult} from "../lib/customAppId";

const apps = [
    {name: "Netflix", appId: "3201907018807", dialId: "Netflix"},
    {name: "YouTube", appId: "111299001912", dialId: "YouTube"},
];

describe("customAppIdResult", function () {
    it("offers a typed Tizen app ID that isn't in the list", function () {
        expect(customAppIdResult("3201908019041", apps, "App ID")).to.deep.equal({
            name: "3201908019041",
            description: "App ID",
            appId: "3201908019041",
            dialId: "",
        });
        expect(customAppIdResult(" kIciSQlYEM.plex ", apps, "App ID")?.appId).to.equal("kIciSQlYEM.plex");
    });

    it("ignores app names and short queries", function () {
        expect(customAppIdResult("Tele2 Play", apps, "App ID")).to.equal(undefined);
        expect(customAppIdResult("netflix", apps, "App ID")).to.equal(undefined);
        expect(customAppIdResult("123", apps, "App ID")).to.equal(undefined);
        expect(customAppIdResult("", apps, "App ID")).to.equal(undefined);
    });

    it("doesn't duplicate an app ID that is already listed", function () {
        expect(customAppIdResult("3201907018807", apps, "App ID")).to.equal(undefined);
    });
});
