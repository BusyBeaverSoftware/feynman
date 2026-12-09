// Served by scripts/vite-plugin-lab-sandbox.ts.
declare module "virtual:lab-sandbox" {
  /** The sandbox iframe's whole document, CSP included. */
  export const labSrcdoc: string;
}

// Debug self-test only (scripts/lab-security.sh).
declare module "virtual:lab-sandbox-selftest" {
  /** The forge probe's document: lab.html's CSP, with the hash of forge-probe.boot.js. */
  export const forgeProbeSrcdoc: string;
}
