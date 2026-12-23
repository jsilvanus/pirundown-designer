import { readAccessConfig, type AccessConfig } from "./access.js";

export interface AppConfig {
  /** Access levels (docs/access-levels). */
  access?: AccessConfig | undefined;
  port: number;
  host: string;
  pirundownUrl: string;
  pigraphicsUrl: string;
  piswitchUrl: string;
  picamUrl: string;
  pigatewayUrl: string;
  piagentUrl: string;
  defaultParish: string;
  preferGateway: boolean;
  venueProfilePath?: string;
}

export function loadConfig(): AppConfig {
  return {
    access: readAccessConfig(process.env, "PIRUNDOWN_DESIGNER"),
    port: parseInt(process.env.PORT || "3610", 10),
    host: process.env.HOST || "0.0.0.0",
    pirundownUrl: (process.env.PIRUNDOWN_URL || "http://localhost:3400").replace(/\/+$/, ""),
    pigraphicsUrl: (process.env.PIGRAPHICS_URL || "http://localhost:3201").replace(/\/+$/, ""),
    piswitchUrl: (process.env.PISWITCH_URL || "http://localhost:3103").replace(/\/+$/, ""),
    picamUrl: (process.env.PICAM_URL || "http://localhost:3102").replace(/\/+$/, ""),
    pigatewayUrl: (process.env.PIGATEWAY_URL || "http://localhost:3000").replace(/\/+$/, ""),
    piagentUrl: (process.env.PIAGENT_URL || "http://localhost:3301").replace(/\/+$/, ""),
    defaultParish: process.env.DEFAULT_PARISH || "Riihimäen Keskuskirkko",
    preferGateway: process.env.PREFER_GATEWAY === "true" || process.env.USE_GATEWAY === "true",
    venueProfilePath: process.env.VENUE_PROFILE_PATH || undefined,
  };
}
