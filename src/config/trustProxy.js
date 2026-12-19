/**
 * Parse the TRUST_PROXY setting into a value for Express's `trust proxy`.
 *
 * - unset or empty: undefined, so `trust proxy` stays off (clients reach the service directly);
 * - a non-negative integer: that number of trusted hops (Express reads the string "1" as an address);
 * - anything else: a comma-separated list of addresses, subnets, or the names loopback, linklocal
 *   and uniquelocal, passed through as a string.
 *
 * `true` is refused: it trusts every hop, so any client could spoof X-Forwarded-For and bypass
 * the rate limiters.
 */
function parseTrustProxy(value) {
    const setting = (value ?? '').trim();
    if (setting === '') {
        return undefined;
    }
    if (setting.toLowerCase() === 'true') {
        throw new Error(
            'TRUST_PROXY=true trusts every proxy hop and lets clients spoof X-Forwarded-For. '
            + 'Set the number of proxy hops (e.g. 1) or the proxy addresses/subnets instead.',
        );
    }
    if (/^\d+$/.test(setting)) {
        return Number(setting);
    }
    return setting;
}

module.exports = { parseTrustProxy };
