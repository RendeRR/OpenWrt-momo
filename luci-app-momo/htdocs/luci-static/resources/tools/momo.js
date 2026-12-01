'use strict';
'require baseclass';
'require uci';
'require fs';
'require rpc';
'require request';

const callRCList = rpc.declare({
    object: 'rc',
    method: 'list',
    params: ['name'],
    expect: { '': {} }
});

const callRCInit = rpc.declare({
    object: 'rc',
    method: 'init',
    params: ['name', 'action'],
    expect: { '': {} }
});

const callFileWrite = rpc.declare({
    object: 'file',
    method: 'write',
    params: ['path', 'data', 'append', 'mode']
});

const callMomoGetPaths = rpc.declare({
    object: 'luci.momo',
    method: 'get_paths',
    expect: { '': {} }
});

const callMomoVersion = rpc.declare({
    object: 'luci.momo',
    method: 'version',
    expect: { '': {} }
});

const callMomoProfile = rpc.declare({
    object: 'luci.momo',
    method: 'profile',
    params: ['defaults'],
    expect: { '': {} }
});

const callMomoGetLog = rpc.declare({
    object: 'luci.momo',
    method: 'get_log',
    params: ['type', 'max_bytes'],
    expect: { '': {} }
});

const callMomoUpdateSingbox = rpc.declare({
    object: 'luci.momo',
    method: 'update_singbox',
    params: ['version', 'mirror'],
    expect: { '': {} }
});

const callMomoUpdateSingboxStatus = rpc.declare({
    object: 'luci.momo',
    method: 'update_singbox_status',
    expect: { '': {} }
});

const callMomoCheckProfile = rpc.declare({
    object: 'luci.momo',
    method: 'check_profile',
    params: ['path'],
    expect: { '': {} }
});

const callMomoFormatProfile = rpc.declare({
    object: 'luci.momo',
    method: 'format_profile',
    params: ['path'],
    expect: { '': {} }
});

const callMomoUpdateSubscription = rpc.declare({
    object: 'luci.momo',
    method: 'update_subscription',
    params: ['section_id'],
    expect: { '': {} }
});

const callMomoAPI = rpc.declare({
    object: 'luci.momo',
    method: 'api',
    params: ['method', 'path', 'query', 'body'],
    expect: { '': {} }
});

const callMomoGetIdentifiers = rpc.declare({
    object: 'luci.momo',
    method: 'get_identifiers',
    expect: { '': {} }
});

const callMomoDebug = rpc.declare({
    object: 'luci.momo',
    method: 'debug',
    expect: { '': {} }
});

let cachedPathsPromise = null;

return baseclass.extend({
    getPaths: function () {
        if (!cachedPathsPromise) {
            cachedPathsPromise = callMomoGetPaths().catch(function (err) {
                cachedPathsPromise = null;
                throw err;
            });
        }
        return cachedPathsPromise;
    },

    status: async function () {
        return (await callRCList('momo'))?.momo?.running;
    },

    reload: function () {
        return callRCInit('momo', 'reload');
    },

    restart: function () {
        return callRCInit('momo', 'restart');
    },

    writefile: function (path, data, mode) {
        if (!path) {
            return Promise.resolve();
        }
        data = (data != null) ? String(data) : '';
        mode = (mode != null) ? mode : 0o644;

        const encoder = new TextEncoder();
        const decoder = new TextDecoder();
        const chunkSize = 8 * 1024;

        const bytes = encoder.encode(data);

        if (bytes.length <= chunkSize) {
            return callFileWrite(path, data, false, mode);
        }

        let promise = Promise.resolve();
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
            const chunkStart = offset;
            const chunkEnd = Math.min(offset + chunkSize, bytes.length);
            const isLastChunk = chunkEnd === bytes.length;
            const chunkBytes = bytes.slice(chunkStart, chunkEnd);
            const chunk = decoder.decode(chunkBytes, { stream: !isLastChunk });
            const append = offset > 0;
            promise = promise.then(() => callFileWrite(path, chunk, append, mode));
        }

        return promise;
    },

    version: function () {
        return callMomoVersion();
    },

    profile: function (defaults) {
        return callMomoProfile(defaults);
    },

    updateSingbox: function (version, mirror) {
        return callMomoUpdateSingbox(version, mirror || 'auto');
    },

    updateSingboxStatus: function () {
        return callMomoUpdateSingboxStatus();
    },

    checkProfile: function (path) {
        return callMomoCheckProfile(path || '/tmp/momo_editor.json');
    },

    formatProfile: function (path) {
        return callMomoFormatProfile(path || '/tmp/momo_editor.json');
    },

    updateSubscription: function (section_id) {
        return callMomoUpdateSubscription(section_id);
    },

    updateDashboard: function () {
        return callMomoAPI('POST', '/upgrade/ui');
    },

    openDashboard: async function () {
        const profile = await callMomoProfile({ 'experimental': { 'clash_api': { 'external_controller': null, 'secret': null } } });
        const apiListen = profile?.['experimental']?.['clash_api']?.['external_controller'];
        const apiSecret = profile?.['experimental']?.['clash_api']?.['secret'] ?? '';
        if (!apiListen) {
            return Promise.reject('Clash API has not been configured');
        }
        const apiPort = apiListen.substring(apiListen.lastIndexOf(':') + 1);
        const params = {
            host: window.location.hostname,
            hostname: window.location.hostname,
            port: apiPort,
            secret: apiSecret
        };
        const query = new URLSearchParams(params).toString();
        const url = `http://${window.location.hostname}:${apiPort}/ui/?${query}`;
        setTimeout(function () { window.open(url, '_blank'); }, 0);
        return Promise.resolve();
    },

    openSingboxDashboard: async function () {
        const profile = await callMomoProfile({ 'services': [] });
        const apiService = profile?.['services']?.find(s => s.type === 'api');
        const apiPort = apiService?.['listen_port'];
        const apiSecret = apiService?.['secret'] ?? '';
        const isTls = apiService?.['tls']?.['enabled'] === true;
        const dashPath = apiService?.['dashboard']?.['path'] || 'dashboard';
        if (!apiPort) {
            return Promise.reject('sing-box API has not been configured');
        }
        const params = {
            host: window.location.hostname,
            hostname: window.location.hostname,
            port: apiPort,
            secret: apiSecret
        };
        const query = new URLSearchParams(params).toString();
        const protocol = isTls ? 'https' : 'http';
        const url = `${protocol}://${window.location.hostname}:${apiPort}/${dashPath}/login.html?${query}`;
        setTimeout(function () { window.open(url, '_blank'); }, 0);
        return Promise.resolve();
    },

    getIdentifiers: function () {
        return callMomoGetIdentifiers();
    },

    listProfiles: async function () {
        const paths = await this.getPaths();
        return L.resolveDefault(fs.list(paths.profiles_dir), []);
    },

    getLogStat: function (type, maxBytes) {
        return L.resolveDefault(callMomoGetLog(type, maxBytes || 131072), { content: '', size: 0, mtime: 0 });
    },

    getAppLog: async function () {
        const res = await this.getLogStat('app');
        return res?.content ?? '';
    },

    getCoreLog: async function () {
        const res = await this.getLogStat('core');
        return res?.content ?? '';
    },

    clearAppLog: async function () {
        const paths = await this.getPaths();
        return this.writefile(paths.app_log_path, '');
    },

    clearCoreLog: async function () {
        const paths = await this.getPaths();
        return this.writefile(paths.core_log_path, '');
    },

    debug: function () {
        return callMomoDebug();
    },
});
