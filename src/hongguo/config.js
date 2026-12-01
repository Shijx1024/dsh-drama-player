// Content defaults used by hongguo-desktop's domestic playback transport.
// The bundled device and installation IDs are the same as the previous client.

export const passportUa = 'com.phoenix.read/73932 (Linux; U; Android 12; zh_CN_#Hans; PGT-AN10; Build/V417IR;tt-ok/3.12.13.20)'

export const guestQuery = {
  aid: '8662',
  app_name: 'novelread',
  version_code: '73932',
  version_name: '7.3.9.32',
  channel: 'vivo_8662_64',
  device_platform: 'android',
  device_type: 'PGT-AN10',
  os_version: '12',
  update_version_code: '73932',
  device_id: '1483706410468393',
  iid: '1483706410472489',
  cdid: 'e6225c85-a5d9-420c-8a4f-44ae89f87f3e',
}

export const guestHeaders = {
  'user-agent': passportUa,
  'x-tt-store-region': 'cn',
  'x-tt-store-region-src': 'did',
  'passport-sdk-version': '5051452',
}

export const guestHost = 'api5-normal-sinfonlineb.fqnovel.com'

// Session headers the reference backend refreshes from a live app session.
export function sessionOverrides(env = process.env) {
  const overrides = {}
  if (env.HONGGUO_COOKIE) overrides.cookie = env.HONGGUO_COOKIE
  if (env.HONGGUO_XTT_TOKEN) overrides['x-tt-token'] = env.HONGGUO_XTT_TOKEN
  return overrides
}
