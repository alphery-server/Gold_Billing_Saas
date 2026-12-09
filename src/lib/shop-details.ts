export interface ShopDetailsData {
  name: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  gstin: string;
  pan: string;
  stateName?: string;
}

export function buildShopDetails(
  tenant: {
    name: string;
    address: string | null;
    city: string | null;
    state: string | null;
    pincode: string | null;
    phone: string | null;
    email: string;
    gstin: string | null;
    panNumber: string | null;
  } | null,
  storeSetting: {
    tradeLegalName: string | null;
    bisLicenseNumber: string | null;
  } | null
): ShopDetailsData {
  const addressParts = [
    tenant?.address,
    tenant?.city,
    tenant?.state,
    tenant?.pincode,
  ].filter((part): part is string => Boolean(part && part.trim()));

  const fullAddress =
    addressParts.length > 0
      ? addressParts.join(", ")
      : "Showroom Address Not Configured";

  return {
    name: storeSetting?.tradeLegalName || tenant?.name || "Jewellery Showroom",
    tagline: storeSetting?.bisLicenseNumber
      ? `BIS Hallmarked Jewellers · License ${storeSetting.bisLicenseNumber}`
      : "BIS Hallmarked Gold & Diamond Specialists",
    address: fullAddress,
    phone: tenant?.phone || "—",
    email: tenant?.email || "—",
    gstin: tenant?.gstin || "Unregistered",
    pan: tenant?.panNumber || "—",
    stateName: tenant?.state || tenant?.city || undefined,
  };
}
