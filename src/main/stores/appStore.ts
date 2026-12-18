import Store from 'electron-store';
import { PATH_CONFIG_DEFAULTS, type WritableAppConfigKey } from '../../shared/config/pathConfig';

export const APP_CONFIG_VERSION = 6;
export { PATH_CONFIG_DEFAULTS };

const LEGACY_SETTINGS_DEFAULTS = {
    language: 'zh-CN',
    theme: 'auto',
    enableNotifications: true,
    autoDeleteOutputOnTaskRemove: false,
    useProxyForDownload: false,
    maxConcurrentTasks: 3,
    adbPath: '',
    aaptPath: '',
    apktoolPath: '',
    bundletoolPath: '',
    javaPath: '',
    nodePath: ''
};

const schema = {
    configVersion: {
        type: 'number',
        minimum: 1,
        default: APP_CONFIG_VERSION
    },
    app: {
        type: 'object',
        properties: {
            theme: {
                type: 'string',
                enum: ['light', 'dark'],
                default: 'light'
            },
            language: {
                type: 'string',
                default: 'zh-CN'
            },
            autoStart: {
                type: 'boolean',
                default: false
            },
            minimizeToTray: {
                type: 'boolean',
                default: false
            }
        },
        default: {
            theme: 'light',
            language: 'zh-CN',
            autoStart: false,
            minimizeToTray: false
        }
    },
    runtime: {
        type: 'string',
        default: PATH_CONFIG_DEFAULTS.runtime
    },
    // 运行时清单来源：'' = 随包内置；http(s)://... = 远程链接；其它 = 本地文件路径。
    // 启动时由 runtime/manager 的 loadConfiguredManifest 读取。
    runtimeManifest: {
        type: 'string',
        default: ''
    },
    server: {
        type: 'string',
        default: PATH_CONFIG_DEFAULTS.server
    },
    serverEntry: {
        type: 'string',
        default: PATH_CONFIG_DEFAULTS.serverEntry
    },
    runtimeExecutable: {
        type: 'string',
        default: PATH_CONFIG_DEFAULTS.runtimeExecutable
    },
    devServerUrl: {
        type: 'string',
        default: PATH_CONFIG_DEFAULTS.devServerUrl
    },
    rendererEntry: {
        type: 'string',
        default: PATH_CONFIG_DEFAULTS.rendererEntry
    },
    preloadCandidates: {
        type: 'array',
        items: {
            type: 'string'
        },
        default: PATH_CONFIG_DEFAULTS.preloadCandidates
    },
    commands: {
        type: 'object',
        properties: {
            timeout: {
                type: 'number',
                minimum: 1000,
                default: 30000
            },
            maxHistory: {
                type: 'number',
                minimum: 10,
                default: 100
            },
            outputFormat: {
                type: 'string',
                enum: ['json', 'text'],
                default: 'json'
            }
        },
        default: {
            timeout: 30000,
            maxHistory: 100,
            outputFormat: 'json'
        }
    },
    logs: {
        type: 'object',
        properties: {
            level: {
                type: 'string',
                enum: ['debug', 'info', 'warn', 'error'],
                default: 'info'
            },
            maxSize: {
                type: 'number',
                minimum: 1,
                default: 10
            },
            maxFiles: {
                type: 'number',
                minimum: 1,
                default: 5
            },
            enableConsole: {
                type: 'boolean',
                default: true
            },
            enableFile: {
                type: 'boolean',
                default: true
            }
        },
        default: {
            level: 'info',
            maxSize: 10,
            maxFiles: 5,
            enableConsole: true,
            enableFile: true
        }
    },
    output: {
        type: 'object',
        properties: {
            output: {
                type: 'string',
                default: ''
            }
        },
        default: {
            output: ''
        }
    },
    language: {
        type: 'string',
        default: LEGACY_SETTINGS_DEFAULTS.language
    },
    theme: {
        type: 'string',
        enum: ['auto', 'light', 'dark'],
        default: LEGACY_SETTINGS_DEFAULTS.theme
    },
    timeout: {
        type: 'number',
        minimum: 10,
        maximum: 600,
        default: 300
    },
    enableNotifications: {
        type: 'boolean',
        default: LEGACY_SETTINGS_DEFAULTS.enableNotifications
    },
    autoDeleteOutputOnTaskRemove: {
        type: 'boolean',
        default: LEGACY_SETTINGS_DEFAULTS.autoDeleteOutputOnTaskRemove
    },
    useProxyForDownload: {
        type: 'boolean',
        default: LEGACY_SETTINGS_DEFAULTS.useProxyForDownload
    },
    maxConcurrentTasks: {
        type: 'number',
        minimum: 1,
        maximum: 16,
        default: LEGACY_SETTINGS_DEFAULTS.maxConcurrentTasks
    },
    adbPath: {
        type: 'string',
        default: LEGACY_SETTINGS_DEFAULTS.adbPath
    },
    aaptPath: {
        type: 'string',
        default: LEGACY_SETTINGS_DEFAULTS.aaptPath
    },
    apktoolPath: {
        type: 'string',
        default: LEGACY_SETTINGS_DEFAULTS.apktoolPath
    },
    bundletoolPath: {
        type: 'string',
        default: LEGACY_SETTINGS_DEFAULTS.bundletoolPath
    },
    javaPath: {
        type: 'string',
        default: LEGACY_SETTINGS_DEFAULTS.javaPath
    },
    nodePath: {
        type: 'string',
        default: LEGACY_SETTINGS_DEFAULTS.nodePath
    },
    signatureConfigs: {
        type: 'array',
        default: []
    },
    automation: {
        // v3: `projects` + the `ui` page-preference bag (which used to be six
        // ad-hoc `bt:*` localStorage keys on the renderer side). The nested
        // defaults are merged into an existing document by
        // `mergeMissingDefaults`, so `projects` and the user's saved values
        // survive the upgrade.
        type: 'object',
        default: {
            version: 3,
            projects: [],
            ui: {
                deviceId: '',
                captureTraffic: false,
                trafficHostFilter: '',
                elementTimeoutMs: 10000,
                colLeft: 240,
                colRight: 320,
                continueOnError: false,
                abortOnCrash: true,
                enableChineseInput: true,
                // 每个步骤执行前的默认等待（ms，0 = 不等待）；单步可用 delay_ms 覆盖
                stepIntervalMs: 300
            }
        }
    }
};

const appStore = new Store<Record<string, any>>({
    name: 'app-config',
    schema: schema as any
});

function cloneDefaultValue(defaultValue: any): any {
    if (Array.isArray(defaultValue)) {
        return [...defaultValue];
    }
    if (defaultValue && typeof defaultValue === 'object') {
        const output = {};
        Object.keys(defaultValue).forEach((key) => {
            output[key] = cloneDefaultValue(defaultValue[key]);
        });
        return output;
    }
    return defaultValue;
}

function mergeMissingDefaults(currentValue: any, defaultValue: any): any {
    if (Array.isArray(defaultValue)) {
        return Array.isArray(currentValue) ? currentValue : [...defaultValue];
    }
    if (defaultValue && typeof defaultValue === 'object') {
        const base: Record<string, any> = currentValue && typeof currentValue === 'object' && !Array.isArray(currentValue)
            ? { ...currentValue }
            : {};
        Object.keys(defaultValue).forEach(key => {
            if (typeof base[key] === 'undefined') {
                const nextDefault = defaultValue[key];
                base[key] = Array.isArray(nextDefault)
                    ? [...nextDefault]
                    : nextDefault && typeof nextDefault === 'object'
                        ? mergeMissingDefaults(undefined, nextDefault)
                        : nextDefault;
            } else if (defaultValue[key] && typeof defaultValue[key] === 'object' && !Array.isArray(defaultValue[key])) {
                base[key] = mergeMissingDefaults(base[key], defaultValue[key]);
            }
        });
        return base;
    }
    return typeof currentValue === 'undefined' ? defaultValue : currentValue;
}

const MIGRATIONS: Record<number, () => void> = {
    1: () => {
        const appConfig = appStore.get('app');

        if (!appStore.has('language') && appConfig && typeof appConfig.language === 'string') {
            appStore.set('language', appConfig.language);
        }
        if (!appStore.has('theme') && appConfig && typeof appConfig.theme === 'string') {
            if (['auto', 'light', 'dark'].includes(appConfig.theme)) {
                appStore.set('theme', appConfig.theme);
            }
        }
        const preloadCandidates = appStore.get('preloadCandidates');
        if (!Array.isArray(preloadCandidates)) {
            appStore.set('preloadCandidates', cloneDefaultValue(PATH_CONFIG_DEFAULTS.preloadCandidates));
        }
    },
    2: () => {
        appStore.set('preloadCandidates', cloneDefaultValue(PATH_CONFIG_DEFAULTS.preloadCandidates));
        appStore.set('rendererEntry', PATH_CONFIG_DEFAULTS.rendererEntry);
    },
    3: () => {
        appStore.set('preloadCandidates', cloneDefaultValue(PATH_CONFIG_DEFAULTS.preloadCandidates));
        appStore.set('rendererEntry', PATH_CONFIG_DEFAULTS.rendererEntry);
    },
    4: () => {
        appStore.set('preloadCandidates', cloneDefaultValue(PATH_CONFIG_DEFAULTS.preloadCandidates));
        appStore.set('rendererEntry', PATH_CONFIG_DEFAULTS.rendererEntry);
    },
    5: () => {
        // `runtime` stopped being a configurable path: runtime/ is just the
        // container of the bundled tools, always resolved from
        // PATH_CONFIG_DEFAULTS.runtime. Drop any stored override.
        appStore.delete('runtime');
    }
};

function runConfigMigrations() {
    let currentVersion = Number(appStore.get('configVersion') || 1);
    if (!Number.isFinite(currentVersion) || currentVersion < 1) {
        currentVersion = 1;
    }

    while (currentVersion < APP_CONFIG_VERSION) {
        const migrate = MIGRATIONS[currentVersion];
        if (typeof migrate === 'function') {
            migrate();
        }
        currentVersion += 1;
    }

    appStore.set('configVersion', APP_CONFIG_VERSION);
}

function syncStoreDefaults() {
    Object.keys(schema).forEach(key => {
        const defaultValue = (schema as any)[key].default;
        const hasKey = appStore.has(key);
        const currentValue = appStore.get(key);
        const mergedValue = mergeMissingDefaults(currentValue, defaultValue);
        if (!hasKey) {
            appStore.set(key, mergedValue);
            return;
        }
        if (defaultValue && typeof defaultValue === 'object') {
            appStore.set(key, mergedValue);
        }
    });
}

runConfigMigrations();
syncStoreDefaults();

const WRITABLE_TOP_LEVEL_KEYS = new Set<WritableAppConfigKey>(Object.keys(schema) as WritableAppConfigKey[]);

export function isWritableConfigKey(key: string) {
    if (typeof key !== 'string' || !key.trim()) {
        return false;
    }
    const topLevelKey = key.trim().split('.')[0];
    if (topLevelKey === 'configVersion') {
        return false;
    }
    return WRITABLE_TOP_LEVEL_KEYS.has(topLevelKey as WritableAppConfigKey);
}

export function getConfigValue(key?: string) {
    if (!key) {
        return appStore.store;
    }
    return appStore.get(key);
}

export function setConfigValue(key: string, value: unknown) {
    if (!isWritableConfigKey(key)) {
        throw new Error(`Invalid app config key: ${key}`);
    }
    if (typeof value === 'undefined') {
        appStore.delete(key);
        return;
    }
    appStore.set(key, value);
}

export function resetAppConfigToDefaults() {
    const defaults: Record<string, any> = {};
    Object.keys(schema).forEach(key => {
        defaults[key] = cloneDefaultValue((schema as any)[key].default);
    });
    appStore.store = defaults;
}

export default appStore;
