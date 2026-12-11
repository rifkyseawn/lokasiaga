import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadEnvConfig } from "@next/env";
import bcrypt from "bcryptjs";
import { z } from "zod";

const hazardProfileSchema = z.object({
  volcano_indga: z.number().int().min(0).max(3),
  has_lahar_advisory: z.number().int().min(0).max(1),
  ground_movement_risk: z.string().min(1),
  earthquake_risk: z.string().min(1),
  tsunami_risk: z.string().min(1),
  cached_at: z.string().min(1),
});

const semeruAssetSchema = z.object({
  asset_id: z.string().min(1),
  name: z.string().min(1),
  sector: z.enum(["pu_bridge", "health_facility", "pln_substation", "rail_airport"]),
  lat: z.number().min(-11).max(6),
  lng: z.number().min(95).max(141),
  osm_node_id: z.string().nullable().optional(),
  betweenness_score: z.number().min(0).max(1),
  structural_vulnerability: z.string().default("belum_diisi_pu"),
  dependent_villages: z.array(z.string()),
  dependent_pop: z.number().int().min(0),
  inspection_status: z.enum(["perlu_inspeksi", "aman", "ditutup"]).default("perlu_inspeksi"),
  hazard_profile: hazardProfileSchema,
});

const semeruAssetsFileSchema = z.object({
  assets: z.array(semeruAssetSchema).min(35),
});

async function main() {
  loadEnvConfig(process.cwd());

  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL belum disetel di .env.local atau environment.");
  }

  const adminUsername = (process.env.ADMIN_USERNAME || "operator_pu").trim();
  const adminInitPassword = process.env.ADMIN_INIT_PASSWORD;
  if (!adminInitPassword || adminInitPassword.length < 8) {
    throw new Error("ADMIN_INIT_PASSWORD wajib disetel (minimal 8 karakter) di .env.local sebelum seeding.");
  }

  const filePath = join(process.cwd(), "data", "semeru_assets.json");
  const raw = JSON.parse(await readFile(filePath, "utf8")) as unknown;
  const parsed = semeruAssetsFileSchema.parse(raw);

  const { db } = await import("../src/db");
  const { assets, assetHazardProfiles, users } = await import("../src/db/schema");

  try {
    const passwordHash = await bcrypt.hash(adminInitPassword, 12);

    await db.transaction(async (tx) => {
      for (const item of parsed.assets) {
        await tx
          .insert(assets)
          .values({
            assetId: item.asset_id,
            name: item.name,
            sector: item.sector,
            lat: item.lat,
            lng: item.lng,
            osmNodeId: item.osm_node_id ?? null,
            betweennessScore: item.betweenness_score,
            structuralVulnerability: item.structural_vulnerability,
            dependentVillages: JSON.stringify(item.dependent_villages),
            dependentPop: item.dependent_pop,
            inspectionStatus: item.inspection_status,
          })
          .onConflictDoUpdate({
            target: assets.assetId,
            set: {
              name: item.name,
              sector: item.sector,
              lat: item.lat,
              lng: item.lng,
              osmNodeId: item.osm_node_id ?? null,
              betweennessScore: item.betweenness_score,
              structuralVulnerability: item.structural_vulnerability,
              dependentVillages: JSON.stringify(item.dependent_villages),
              dependentPop: item.dependent_pop,
            },
          });

        const cachedAt = new Date(item.hazard_profile.cached_at);
        const profileValues = {
          volcanoIndga: item.hazard_profile.volcano_indga,
          hasLaharAdvisory: item.hazard_profile.has_lahar_advisory,
          groundMovementRisk: item.hazard_profile.ground_movement_risk,
          earthquakeRisk: item.hazard_profile.earthquake_risk,
          tsunamiRisk: item.hazard_profile.tsunami_risk,
          cachedAt: Number.isNaN(cachedAt.getTime()) ? new Date() : cachedAt,
        };

        await tx
          .insert(assetHazardProfiles)
          .values({
            assetId: item.asset_id,
            ...profileValues,
          })
          .onConflictDoUpdate({
            target: assetHazardProfiles.assetId,
            set: profileValues,
          });
      }

      await tx
        .insert(users)
        .values({
          username: adminUsername,
          passwordHash,
          role: "operator",
        })
        .onConflictDoUpdate({
          target: users.username,
          set: {
            passwordHash,
            role: "operator",
          },
        });
    });

    console.log(
      `[seed_db] Berhasil seed ${parsed.assets.length} aset vital, ${parsed.assets.length} profil bahaya MAGMA, dan akun petugas '${adminUsername}'.`,
    );
  } finally {
    await db.$client.end();
  }
}

main().catch((error: unknown) => {
  console.error("[seed_db] Gagal melakukan seed database:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
