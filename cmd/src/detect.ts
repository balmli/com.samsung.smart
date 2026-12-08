import {SamsungBase} from '../../lib/SamsungBase';
import type {PortResult} from './network';
import type {Detection} from './model';

/** The app's own check for H/J models that need the encrypted driver (returns 'tizen', 'sakep' or undefined). */
export function modelClass(modelName?: string, platformModel?: string): string | undefined {
    return SamsungBase.prototype.modelClass(modelName ?? '', platformModel);
}

/**
 * Picks the Homey driver the same way the drivers decide during pairing:
 * - Samsung: answers http://TV:8001/api/v2/ and is not an H/J model (drivers/Samsung/driver.ts isValidDevice)
 * - Samsung (encrypted): answers http://TV:8001/ms/1.0/ and is an H/J model (drivers/SamsungEncrypted/driver.ts)
 * - Samsung (legacy): port 55000 is open (drivers/SamsungLegacy/driver.ts)
 */
export function detectDriver({apiV2, ms10, ports}: {apiV2?: any; ms10?: any; ports: PortResult[]}): Detection {
    const portOpen = (port: number) => ports.some(p => p.port === port && p.state === 'open');

    if (apiV2?.device) {
        const modelName: string | undefined = apiV2.device.modelName;
        if (apiV2.type === 'Samsung Speaker' || apiV2.device.type === 'Samsung Speaker') {
            return {
                reason: 'The device reports itself as a Samsung speaker.',
                modelName,
                unsupported: 'Samsung speakers are not supported by the Samsung SmartTV app.',
            };
        }
        const mc = modelClass(modelName);
        if (mc === undefined) {
            return {
                driver: 'Samsung',
                reason: 'The TV answers the remote control API on port 8001 (/api/v2/).',
                modelName,
            };
        }
        return {
            driver: 'SamsungEncrypted',
            reason: `The model ${modelName} is an H/J model that needs encrypted pairing.`,
            modelName,
            modelClass: mc,
        };
    }

    if (ms10) {
        const modelName: string | undefined = ms10.ModelName;
        const mc = modelClass(modelName, ms10.Model);
        if (mc) {
            return {
                driver: 'SamsungEncrypted',
                reason: `The TV answers on port 8001 (/ms/1.0/) and ${modelName} is an H/J model that needs encrypted pairing.`,
                modelName,
                modelClass: mc,
            };
        }
        if (portOpen(55000)) {
            return {
                driver: 'SamsungLegacy',
                reason: `The TV answers /ms/1.0/ but ${modelName} is not an H/J model; port 55000 is open, so the legacy driver fits.`,
                modelName,
            };
        }
        return {
            reason: `The TV answers /ms/1.0/ on port 8001, but ${modelName ?? 'the model'} is not an H/J model and port 55000 is closed.`,
            modelName,
            unsupported: 'None of the drivers matches this TV.',
        };
    }

    if (portOpen(55000)) {
        return {
            driver: 'SamsungLegacy',
            reason: 'Port 55000 is open, which older Samsung TVs (2010-2013) use for the remote.',
        };
    }

    const anyOpen = ports.some(p => p.state === 'open');
    if (!anyOpen) {
        return {reason: 'The TV did not answer on any of the ports Samsung TVs use.'};
    }
    return {
        reason: 'The device answers on the network, but not like a Samsung TV the app supports.',
        unsupported: 'None of the drivers matches this device.',
    };
}

/** Model year from the platform code in /api/v2/ ("model": "20_PONTUSM_FTV" -> 2020) or ProductCap ("Y2020"). */
export function modelYear(apiV2?: any, productCap?: string): number | undefined {
    const code: string | undefined = apiV2?.device?.model;
    const fromCode = code?.match(/^(\d{2})_/);
    if (fromCode) {
        return 2000 + Number(fromCode[1]);
    }
    const fromCap = productCap?.match(/\bY(20\d{2})\b/);
    if (fromCap) {
        return Number(fromCap[1]);
    }
    return undefined;
}
