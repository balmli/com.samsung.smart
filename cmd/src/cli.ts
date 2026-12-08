import net from 'node:net';
import {parseArgs} from 'node:util';

import {runDiagnostics} from './diagnose';
import {normalizeMac} from './network';
import {VERSION} from './version';

const HELP = `Samsung TV diagnostics ${VERSION}

Tests a Samsung TV the same way the Samsung SmartTV app for Homey does, and saves a
report you can share with the app developer. Sit in front of the TV when you run it.

Usage:
  npm run diagnostics -- [options]      (from the app folder)
  node samsung-tv-diagnostics.cjs [options]

Options:
  --ip <address>    IP address of the TV (skips the search), e.g. --ip 192.168.1.50
  --mac <address>   MAC address of the TV for Wake-on-LAN, if it cannot be found
  --out <folder>    Folder for the report (default: Desktop, else the current folder)
  --skip-power      Do not turn the TV off and on
  --skip-apps       Do not open Netflix and YouTube
  --verbose         Show the detailed log while testing
  -h, --help        Show this help
  -v, --version     Show the version
`;

async function main(): Promise<number> {
    // Old network libraries print Buffer() deprecation warnings, which would only confuse users.
    process.noDeprecation = true;

    const major = Number(process.versions.node.split('.')[0]);
    if (major < 22 || (major === 22 && Number(process.versions.node.split('.')[1]) < 13)) {
        console.error(
            `This tool needs Node.js 22.13 or newer (the LTS version is recommended). You have ${process.version}. Download it from https://nodejs.org/`,
        );
        return 2;
    }

    let values;
    try {
        ({values} = parseArgs({
            options: {
                ip: {type: 'string'},
                mac: {type: 'string'},
                out: {type: 'string'},
                'skip-power': {type: 'boolean', default: false},
                'skip-apps': {type: 'boolean', default: false},
                verbose: {type: 'boolean', default: false},
                help: {type: 'boolean', short: 'h', default: false},
                version: {type: 'boolean', short: 'v', default: false},
            },
            strict: true,
        }));
    } catch (err: any) {
        console.error(`${err.message}\n\n${HELP}`);
        return 2;
    }
    if (values.help) {
        console.log(HELP);
        return 0;
    }
    if (values.version) {
        console.log(VERSION);
        return 0;
    }
    if (values.ip && !net.isIPv4(values.ip)) {
        console.error(`"${values.ip}" is not a valid IP address. It should look like 192.168.1.50.`);
        return 2;
    }
    if (values.mac && !normalizeMac(values.mac)) {
        console.error(`"${values.mac}" is not a valid MAC address. It should look like 8c:79:f5:12:34:56.`);
        return 2;
    }

    return runDiagnostics({
        ip: values.ip,
        mac: values.mac,
        out: values.out,
        skipPower: values['skip-power'],
        skipApps: values['skip-apps'],
        verbose: values.verbose,
    });
}

main().then(
    code => process.exit(code),
    err => {
        console.error(err);
        process.exit(1);
    },
);
