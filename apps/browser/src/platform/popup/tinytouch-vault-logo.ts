import { svg } from "@bitwarden/assets/svg";

/** Wordmark shown where the upstream extension shows the Bitwarden logo. */
export const TinyTouchVaultLogo = svg`
  <svg viewBox="0 0 290 45" xmlns="http://www.w3.org/2000/svg">
    <title>tinyTouch Vault</title>
    <circle cx="22.5" cy="22.5" r="20" fill="none" stroke-width="3" class="tw-stroke-marketing-logo" />
    <g fill="none" stroke-linecap="round" stroke-width="2.4" class="tw-stroke-marketing-logo">
      <path d="M15 17.5a9 9 0 0 1 15 0" />
      <path d="M13.5 24a9 9 0 0 1 18 0c0 3-.6 5.5-1.6 7.6" />
      <path d="M17.5 32.5c1-2.4 1.5-5 1.5-8.5a3.5 3.5 0 0 1 7 0c0 4.4-.8 7.6-2.3 10.3" />
      <path d="M22.5 24c0 4.5-.9 8-2.6 11" />
    </g>
    <text x="54" y="32" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
      font-size="27" font-weight="600" class="tw-fill-marketing-logo">tinyTouch Vault</text>
  </svg>
`;
