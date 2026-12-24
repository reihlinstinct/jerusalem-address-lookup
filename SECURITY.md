# Security policy

Report issues using [GitHub private vulnerability reporting](https://github.com/reihlinstinct/jerusalem-address-lookup/security/advisories/new). Do not put real customer coordinates, credentials, photos or reports in an issue. Use synthetic locations when possible. The maintained line is v1. Deploys should disable logs, traces, preview URLs and tail consumers. The Worker never accepts or proxies municipal credentials or filings.

Latitude and longitude appear in the HTTPS GET URL. The app emits no logs; disable Worker telemetry. Cloudflare and network intermediaries may retain operational metadata outside the app. Never put secrets in the lookup URL.
