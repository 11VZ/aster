'use strict';
// Builds Aster for macOS.
//
// Unsigned (default): the same ad-hoc-signed build as before. Touch ID passkeys stay off.
//
// Signed, with Touch ID passkeys: have a "Developer ID Application" certificate in the keychain (or
// CSC_LINK + CSC_KEY_PASSWORD), and put a Developer ID provisioning profile for the App ID
// dev.aster.browser at build/aster.provisionprofile. Your Team ID is read from that profile (or set
// APPLE_TEAM_ID, or "appleTeamId" in package.json). The app is then signed with the hardened runtime and the
// keychain-access-groups entitlement Touch ID passkeys need, and notarized when APPLE_ID +
// APPLE_APP_SPECIFIC_PASSWORD (or an App Store Connect API key) are set.
//
//   node scripts/build-mac.js            build
//   node scripts/build-mac.js --print    show what would be used, without building (works anywhere)
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = require('../package.json');
const appId = pkg.build.appId; // dev.aster.browser
const printOnly = process.argv.includes('--print');
const profile = ['build/aster.provisionprofile', 'build/embedded.provisionprofile'].map((p) => path.join(root, p)).find((p) => fs.existsSync(p)) || null;
const teamId = String(process.env.APPLE_TEAM_ID || pkg.appleTeamId || (profile && readProfile(profile).teams[0]) || '').trim();
const canNotarize = !!((process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD) || process.env.APPLE_API_KEY || process.env.APPLE_KEYCHAIN_PROFILE);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function plist(obj) {
  const val = (v) => (typeof v === 'boolean' ? (v ? '<true/>' : '<false/>') : Array.isArray(v) ? `<array>${v.map((x) => `<string>${esc(x)}</string>`).join('')}</array>` : `<string>${esc(v)}</string>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${Object.entries(obj).map(([k, v]) => `  <key>${esc(k)}</key>${val(v)}`).join('\n')}
</dict>
</plist>
`;
}

// Reads the plist inside a provisioning profile (it is CMS-signed, but the XML is stored as is).
function readProfile(file) {
  const text = fs.readFileSync(file).toString('latin1');
  const xml = text.slice(text.indexOf('<?xml'), text.indexOf('</plist>') + 8);
  const str = (key) => (new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(xml) || [])[1] || '';
  const arr = (key) => [...((new RegExp(`<key>${key}</key>\\s*<array>([\\s\\S]*?)</array>`).exec(xml) || [])[1] || '').matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]);
  return { name: str('Name'), teams: arr('TeamIdentifier'), appIdentifier: str('com.apple.application-identifier'), keychainGroups: arr('keychain-access-groups'), expires: (/<key>ExpirationDate<\/key>\s*<date>([^<]*)<\/date>/.exec(xml) || [])[1] || '' };
}

// Hardened-runtime entitlements every signed Electron browser needs (JIT for V8, camera and
// microphone for websites). Helpers get the same minus anything tied to the app's identity.
const base = {
  'com.apple.security.cs.allow-jit': true,
  'com.apple.security.cs.allow-unsigned-executable-memory': true,
  'com.apple.security.device.camera': true,
  'com.apple.security.device.audio-input': true,
};
const mac = { ...pkg.build.mac };
const extraMetadata = {};
const notes = [];

if (teamId) {
  if (!/^[A-Z0-9]{10}$/.test(teamId)) throw new Error(`appleTeamId "${teamId}" doesn't look like a Team ID (10 letters/digits, see developer.apple.com → Membership).`);
  delete mac.identity; // sign with the Developer ID Application certificate instead of ad hoc
  if (process.env.CSC_NAME) mac.identity = process.env.CSC_NAME;
  mac.hardenedRuntime = true;
  mac.gatekeeperAssess = false;
  mac.notarize = canNotarize;
  mac.extendInfo = {
    ...(mac.extendInfo || {}),
    NSCameraUsageDescription: 'Websites you allow can use the camera.',
    NSMicrophoneUsageDescription: 'Websites you allow can use the microphone.',
    NSBluetoothAlwaysUsageDescription: 'Aster uses Bluetooth to sign in with a passkey on your phone.',
  };
  const entitlements = { ...base };
  if (profile) {
    const p = readProfile(profile);
    const group = `${teamId}.${appId}.webauthn`;
    if (!p.teams.includes(teamId)) throw new Error(`The provisioning profile "${p.name}" belongs to team ${p.teams.join(', ') || '?'}, not ${teamId}.`);
    if (p.appIdentifier && p.appIdentifier !== `${teamId}.${appId}` && p.appIdentifier !== `${teamId}.*`) throw new Error(`The provisioning profile is for ${p.appIdentifier}, not ${teamId}.${appId}. Make it for the App ID ${appId}.`);
    if (p.expires && new Date(p.expires) < new Date()) throw new Error(`The provisioning profile "${p.name}" expired on ${p.expires}.`);
    if (p.keychainGroups.length && !p.keychainGroups.some((g) => g === group || g === `${teamId}.*`)) notes.push(`Note: the profile allows keychain groups ${p.keychainGroups.join(', ')}; Aster uses ${group}.`);
    Object.assign(entitlements, {
      'com.apple.application-identifier': `${teamId}.${appId}`,
      'com.apple.developer.team-identifier': teamId,
      'keychain-access-groups': [group],
    });
    mac.provisioningProfile = profile;
    extraMetadata.webauthnKeychainGroup = group; // read by main.js to turn on Touch ID passkeys
    notes.push(`Touch ID passkeys: on (keychain group ${group}, profile "${p.name}").`);
  } else {
    notes.push('Touch ID passkeys: off. Add your Developer ID provisioning profile as build/aster.provisionprofile to turn them on.');
  }
  fs.mkdirSync(path.join(root, 'build'), { recursive: true });
  mac.entitlements = path.join(root, 'build', 'entitlements.mac.plist');
  mac.entitlementsInherit = path.join(root, 'build', 'entitlements.mac.inherit.plist');
  if (!printOnly) {
    fs.writeFileSync(mac.entitlements, plist(entitlements));
    fs.writeFileSync(mac.entitlementsInherit, plist(base));
  }
  notes.unshift(`Signing for team ${teamId}${canNotarize ? ', then notarizing' : ' (not notarized: set APPLE_ID and APPLE_APP_SPECIFIC_PASSWORD to notarize)'}.`);
  if (printOnly) notes.push(`Entitlements:\n${plist(entitlements)}`);
} else {
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'; // keep the ad-hoc signature
  notes.push('Unsigned build (no Team ID or provisioning profile): Touch ID passkeys stay off.');
}

for (const n of notes) console.log(n);
if (printOnly) {
  console.log(JSON.stringify({ mac: { ...mac, extendInfo: mac.extendInfo ? Object.keys(mac.extendInfo) : undefined }, extraMetadata }, null, 2));
  process.exit(0);
}
if (process.platform !== 'darwin') {
  console.error('Mac builds have to run on a Mac (or the macOS job in .github/workflows/build.yml).');
  process.exit(1);
}

const builder = require('electron-builder');
builder.build({
  targets: builder.Platform.MAC.createTarget(),
  config: { ...pkg.build, mac, extraMetadata: { ...(pkg.build.extraMetadata || {}), ...extraMetadata } },
  publish: 'never',
}).then(() => console.log('Done: see dist/.')).catch((e) => { console.error(e); process.exit(1); });
