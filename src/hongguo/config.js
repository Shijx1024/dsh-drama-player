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

// Passport (登录) edge, ported from desktop_account.py PASSPORT_HOST/PASSPORT_UA.
// The login endpoints validate a full device fingerprint and the app UA; the
// content API's trimmed query and custom UA are rejected with error_code=7.
export const passportHost = 'security.snssdk.com'
export const smsType = '24'

const passportDeviceDefaults = {
  device_brand: 'HONOR', device_type: 'PGT-AN10',
  resolution: '1080*1920', dpi: '480',
  os: 'android', os_version: '12', os_api: '32',
  rom_version: 'V417IR release-keys', host_abi: 'arm64-v8a',
  channel: 'vivo_8662_64', ac: 'wifi', ssmix: 'a',
  language: 'zh', dragon_device_type: 'phone',
  manifest_version_code: '73932', update_version_code: '73932',
  version_code: '73932', version_name: '7.3.9.32',
  pv_player: '73932', compliance_status: '0',
  need_personal_recommend: '1', player_so_load: '1',
  is_android_pad_screen: '0', okhttp_version: '4.2.243.31-douyin',
  use_store_region_cookie: '1', use_new_token_expire_rule: 'true',
  'passport-sdk-version': '5051452',
  aid: '8662', app_name: 'novelread', device_platform: 'android',
  gender: '2', har_status: '0', charging: '0',
  network_type: '4', down_speed: '60000', font_scale: '100',
  battery_pct: '93', screen_brightness: '102', current_volume: '0',
  app_dark_mode: '0', sys_dark_mode: '0', sys_mini_window: '0',
  app_mini_window: '0', is_power_save_mode: '0',
  normal_session_cnt_in_day: '1', normal_session_cnt_in_life: '1',
  cold_start_session_cnt_in_day: '1', cold_start_session_cnt_in_life: '1',
}

export const passportDevice = {
  ...passportDeviceDefaults,
  device_id: guestQuery.device_id,
  iid: guestQuery.iid,
  cdid: guestQuery.cdid,
  normal_session_id: '7f4f1c62-4a5d-4b7e-9d3f-3f5b8c1d2a61#1',
  cold_start_session_id: 'd0b4a75e-2c8f-4e19-8a51-6b2d9f0c4e33',
}

// Session headers the reference backend refreshes from a live app session.
export function sessionOverrides(env = process.env) {
  const overrides = {}
  if (env.HONGGUO_COOKIE) overrides.cookie = env.HONGGUO_COOKIE
  if (env.HONGGUO_XTT_TOKEN) overrides['x-tt-token'] = env.HONGGUO_XTT_TOKEN
  return overrides
}
