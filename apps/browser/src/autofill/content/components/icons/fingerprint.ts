import { css } from "@emotion/css";
import { html } from "lit";

import { IconProps } from "../common-types";
import { buildIconColorRule, ruleNames, themes } from "../constants/styles";

/** tinyTouch fingerprint mark, shown where the upstream extension shows the Bitwarden shield. */
export function Fingerprint({ ariaHidden = true, color, theme }: IconProps) {
  const shapeColor = color || themes[theme].brandLogo;

  return html`
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 45 45"
      fill="none"
      aria-hidden="${ariaHidden}"
    >
      <g class=${css(buildIconColorRule(shapeColor, ruleNames.stroke))}>
        <circle cx="22.5" cy="22.5" r="20" stroke-width="3.6" />
        <path
          stroke-width="3"
          stroke-linecap="round"
          d="M12.5 31V22a10 10 0 0 1 20 0v4M17.5 33V22a5 5 0 0 1 10 0v9M22.5 22v13"
        />
      </g>
    </svg>
  `;
}
