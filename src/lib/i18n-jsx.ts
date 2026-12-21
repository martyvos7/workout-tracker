import { createElement, Fragment, type ReactNode } from "react";
import { messageParts } from "./i18n.ts";

/** Like tr, for sentences that contain elements: trx`Message ${<b>{name}</b>} now`. */
export function trx(strings: TemplateStringsArray, ...args: ReactNode[]): ReactNode {
  return createElement(Fragment, null, ...messageParts(strings).map((p) => (typeof p === "number" ? args[p] : p)));
}
