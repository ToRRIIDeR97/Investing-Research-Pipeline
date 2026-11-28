import { NextRequest } from "next/server";
import { db } from "@/db";
import { assets, asset_classifications, instruments, listings } from "@/db/schema/core";
import { research_profiles } from "@/db/schema/profiles";
import { handleApiError, successResponse } from "@/lib/api/errors";
import { ApiError } from "@/lib/api/errors";
import { eq } from "drizzle-orm";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    const [asset] = await db
      .select()
      .from(assets)
      .where(eq(assets.id, id))
      .limit(1);

    if (!asset) {
      throw new ApiError("Asset not found", 404, "NOT_FOUND");
    }

    // Independent reads, so one round trip's wait instead of four in a row.
    const [classifications, assetInstruments, assetListings, [profile]] = await Promise.all([
      db.select().from(asset_classifications).where(eq(asset_classifications.asset_id, id)),
      db.select().from(instruments).where(eq(instruments.asset_id, id)),
      db.select({ listing: listings }).from(listings).innerJoin(instruments, eq(instruments.id, listings.instrument_id))
        .where(eq(instruments.asset_id, id)).then((rows) => rows.map((row) => row.listing)),
      asset.primary_profile_id
        ? db.select({ name: research_profiles.name }).from(research_profiles).where(eq(research_profiles.id, asset.primary_profile_id)).limit(1)
        : Promise.resolve([] as { name: string }[]),
    ]);
    const profileName = profile?.name ?? null;

    return successResponse({
      ...asset,
      classifications,
      instruments: assetInstruments,
      listings: assetListings,
      profile_name: profileName,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
