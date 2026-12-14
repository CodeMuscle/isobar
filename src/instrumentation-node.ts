import { hub } from "./server/hub";

// End open SSE streams on shutdown so rolling deploys finish and browsers move to the new instance.
for (const sig of ["SIGTERM", "SIGINT"] as const) process.once(sig, () => hub().shutdown());
