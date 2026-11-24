# tinyTouch Vault

Source code of **tinyTouch Vault**, a browser extension that manages the passwords and
passkeys in your Bitwarden account and unlocks your vault with a tinyTouch fingerprint
device.

> tinyTouch Vault is a modified version of the open-source Bitwarden browser extension
> ([bitwarden/clients](https://github.com/bitwarden/clients)). It is not made, endorsed or
> supported by Bitwarden, Inc. "Bitwarden" is a trademark of Bitwarden, Inc. Please do not
> contact Bitwarden about this extension.

## What it adds

- **Unlock with a touch.** When the vault is locked and you ask to fill a login, touch your
  tinyTouch and the vault unlocks. Setup asks for your master password once.
- **Sign in with the passkey stored on your tinyTouch**, from the extension itself.

See [TINYTOUCH_VAULT.md](TINYTOUCH_VAULT.md) for how these work and which files changed.

## Requirements

- A tinyTouch device and the tinyTouch desktop app for macOS.
- A Bitwarden account (bitwarden.com, bitwarden.eu or a self-hosted server).

## Build the extension

Node.js and npm versions follow `package.json`.

```sh
npm ci
npm run build:prod:chrome --workspace @bitwarden/browser
```

The unpacked extension is written to `apps/browser/build/`.

This repository keeps the layout of the upstream project so the extension builds the same
way. Only the browser extension in `apps/browser` is part of tinyTouch Vault. The other
upstream apps are kept unchanged because the build shares code with them. Code under the
Bitwarden License (`bitwarden_license/`) is not included.

## License

GNU General Public License v3.0, like the upstream code. See [LICENSE_GPL.txt](LICENSE_GPL.txt)
and [LICENSE.txt](LICENSE.txt).

## Privacy and contact

- Privacy policy: <https://mr-old-youtube.github.io/tinytouch-vault/privacy-policy.html>
- Contact: <mrold.youtuber@icloud.com>
