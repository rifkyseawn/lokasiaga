import { empty, handle, json, query } from "@/lib/api-input";
import { clearOfficerSession, requireOfficerWithCsrf } from "@/lib/auth";
import { magmaResponse } from "@/lib/magma-response";

export async function POST(request: Request) {
  return handle(async () => {
    await requireOfficerWithCsrf(request);
    query(request, empty);
    await json(request, empty, true);
    await clearOfficerSession();
    return magmaResponse({ logged_out: true });
  });
}
