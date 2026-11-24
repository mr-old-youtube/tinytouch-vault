# tinyTouch Vault

tinyTouch Vault is a modified version of the Bitwarden browser extension
(<https://github.com/bitwarden/clients>). It is not made, endorsed or supported by
Bitwarden, Inc. "Bitwarden" is a trademark of Bitwarden, Inc.

The extension works with Bitwarden accounts. It adds two features for people who own a
tinyTouch fingerprint device:

- **Unlock with tinyTouch.** A locked vault can be unlocked with a fingerprint touch when
  autofill is requested. Setup asks for the master password once. The extension keeps a
  wrapped copy of the vault key in its local storage, and the tinyTouch desktop app returns
  the wrapping key over Chrome Native Messaging (host `dev.tinytouch.bitwarden`) only after
  a fresh fingerprint match.
- **Log in with passkey from this extension.** The passkey assertion runs in a small window
  that shows the web vault, so the server sees the web vault origin. The PRF output stays
  in the extension and is never sent to the server.

## Changes from upstream

- Name, description, icons and logo changed to tinyTouch Vault.
- `apps/browser/src/key-management/lock/services/tinytouch-unlock.service.ts` and
  `apps/browser/src/platform/ipc/transports/tinytouch-native-messaging.transport.ts`: local
  unlock and the Native Messaging client.
- `apps/browser/src/auth/services/web-vault-*.ts`: passkey login through the web vault window.
- Lock screen, account security settings and autofill entry points call the tinyTouch unlock.

## License

This program is distributed under the GNU General Public License v3.0, like the upstream
code it is based on. See `LICENSE.txt` and `LICENSE_GPL.txt`. Code under
`bitwarden_license/` is not part of tinyTouch Vault builds.

## Build

Node.js and npm versions follow the root `package.json`.

```sh
npm ci
npm run build:prod:chrome --workspace @bitwarden/browser
```

The unpacked extension is written to `apps/browser/build/`.
