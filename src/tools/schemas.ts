import { z } from "zod";

// DNS-1123 labels: the only shape of name these tools accept, before any allowlist check.
export const k8sName = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, "must be a lowercase DNS-1123 label");
export const windows = ["1h", "24h", "7d", "30d"] as const;
