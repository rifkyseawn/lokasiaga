import { empty, handle, json, query, simulationBanner } from "@/lib/api-input";
import { requireOfficerWithCsrf, resetDemoState } from "@/lib/auth";
import { magmaResponse } from "@/lib/magma-response";
import { cachedMeta } from "@/lib/operations";

export async function POST(request: Request) {
  return handle(async () => {
    await requireOfficerWithCsrf(request);
    query(request, empty);
    await json(request, empty, true);
    const reset = await resetDemoState();
    return magmaResponse({ ...reset, simulation_banner: simulationBanner,
      warning: reset.photos_cleanup_failed ? "Status demo telah direset; periksa pembersihan penyimpanan foto." : null,
    }, { ...await cachedMeta(), simulation: true });
  }, { simulation: true });
}
