const expect = require("chai").expect;

import {createSamsungClient} from "./test_create_samsung_client";
const samsungClient = createSamsungClient();

describe("modelClass", function () {

    describe("modelClass", function () {

        it("undefined", function () {
            [
                'QE65QN95BATXXC',
                'UE55KS8005',
                'UE46F8000'
            ].forEach(model => {
                expect(samsungClient.modelClass(model)).to.eql(undefined);
            });
        });

        it("sakep", function () {
            [
                'UE48H6270',
                'UE48H6400',
                'UE55H6400',
                'UE50HU6900',
                'UE55HU7500'
            ].forEach(model => {
                expect(samsungClient.modelClass(model)).to.eql('sakep');
            });
        });

        it("tizen", function () {
            [
                'UE48J6300',
                'UE40JU6000',
                'UN40JU6000',
                'UE50JU6800',
                'UE55JU7505',
                'UE55JU7590',
                'UN60JS7000',
                'UE55JS8500',
                'UE48JS9000'
            ].forEach(model => {
                expect(samsungClient.modelClass(model)).to.eql('tizen');
            });
        });

        it("region prefixes", function () {
            // Asian/Australian (UA) and QLED (QA/QE/QN) model names, e.g. UA55JU6700 (#77)
            expect(samsungClient.modelClass('UA55JU6700')).to.eql('tizen');
            expect(samsungClient.modelClass('UA40J5200')).to.eql('tizen');
            expect(samsungClient.modelClass('UA55JS8000')).to.eql('tizen');
            expect(samsungClient.modelClass('UA48H6400')).to.eql('sakep');
            expect(samsungClient.modelClass('UA55HU7000')).to.eql('sakep');
        });

        it("evolution kit", function () {
            // UE46ES8000 upgraded with a SEK-2000 Evolution Kit (2014 / H series platform)
            expect(samsungClient.modelClass('UE46ES8000', '14_GOLFP_SEK_E')).to.eql('sakep');
            // The model name wins when it matches
            expect(samsungClient.modelClass('UE48J6300', '14_GOLFP_SEK_E')).to.eql('tizen');
            // Not upgraded
            expect(samsungClient.modelClass('UE46ES8000')).to.eql(undefined);
            expect(samsungClient.modelClass('UE46ES8000', '12_ECHOP_EU')).to.eql(undefined);
        });
    });
});
