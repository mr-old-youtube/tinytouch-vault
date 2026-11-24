import { svg } from "@bitwarden/assets/svg";

/** Wordmark shown where the upstream extension shows the Bitwarden logo. */
export const TinyTouchVaultLogo = svg`
  <svg viewBox="0 0 290 45" xmlns="http://www.w3.org/2000/svg">
    <title>tinyTouch Vault</title>
    <circle cx="22.5" cy="22.5" r="20" style="fill: none" stroke-width="3" class="tw-stroke-marketing-logo" />
    <g fill="none" stroke-linecap="round" stroke-width="3" class="tw-stroke-marketing-logo">
      <path style="fill: none" d="M12.5 31V22a10 10 0 0 1 20 0v4M17.5 33V22a5 5 0 0 1 10 0v9M22.5 22v13" />
    </g>
    <text x="54" y="32" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
      font-size="27" font-weight="600" class="tw-fill-marketing-logo">tinyTouch Vault</text>
  </svg>
`;
