import { NextResponse } from "next/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

const storefrontDefaults = {
  store_name: "NEXORA",
  tagline: "Everyday, Elevated",
  announcement_enabled: true,
  announcement_text: "✦ YOUR EVERYDAY ESSENTIALS, ALL IN ONE PLACE",
  announcement_secondary: "Free delivery on orders over ৳3,000 ↗",
  hero_eyebrow: "✳ MEET YOUR NEW FAVOURITE STORE",
  hero_title: "Good finds.",
  hero_emphasis: "Great",
  hero_suffix: "everyday.",
  hero_description: "Discover shoes, beauty, accessories and everyday care essentials from brands you love — all in one convenient store.",
  hero_cta_label: "Explore categories",
  hero_cta_href: "#categories",
  footer_email: "",
  footer_phone: "",
  facebook_url: "",
  whatsapp_url: "",
  instagram_url: "",
  youtube_url: "",
};

const storefrontKeys = Object.keys(storefrontDefaults);
const paymentKeys = ["cod_enabled","bkash_enabled","nagad_enabled","bkash_number","nagad_number","bkash_instructions","nagad_instructions"];
const appearanceDefaults = { theme: "light", primary_color: "#5b4bdb", accent_color: "#d8ed8b", page_background: "#f7f6f1", text_color: "#24241f", muted_color: "#77766f", card_background: "#ffffff", page_background_image: "", font_family: "DM Sans", border_radius: "4px" };
const loadingDefaults = { enabled: true, style: "spinner", label: "Loading your experience…", background: "#f7f6f1", color: "#5b4bdb", duration_ms: 450 };
const saleToastDefaults = { enabled: false, title: "Special offer!", message: "Enjoy our latest sale. Shop now!", discount_text: "Special offer", product_ids: [], interval_seconds: 45, duration_ms: 6000, position: "bottom-right" };

const paymentDefaults = {
  cod_enabled: true,
  bkash_enabled: true,
  nagad_enabled: true,
  bkash_number: "+8801747295464",
  nagad_number: "+8801747295464",
  bkash_instructions: "Send Money",
  nagad_instructions: "Send Money",
};

export async function GET() {
  try {
    const db = createSupabaseServiceClient();
    const [{ data: storefront }, { data: payment }, { data: banners }, { data: brands }, { data: appearance }, { data: loading }, { data: saleToast }] = await Promise.all([
      db.from("site_settings").select("value").eq("key", "storefront").maybeSingle(),
      db.from("site_settings").select("value").eq("key", "payment").maybeSingle(),
      db.from("banners").select("id,title,subtitle,image_path,cta_label,cta_href,sort_order").eq("is_active", true).or("starts_at.is.null,starts_at.lte." + new Date().toISOString()).or("ends_at.is.null,ends_at.gt." + new Date().toISOString()).order("sort_order").limit(10),
      db.from("site_settings").select("value").eq("key", "brands").maybeSingle(),
      db.from("site_settings").select("value").eq("key", "appearance").maybeSingle(),
      db.from("site_settings").select("value").eq("key", "loading").maybeSingle(),
      db.from("site_settings").select("value").eq("key", "sale_toast").maybeSingle(),
    ]);
    const rawSaleToast = saleToast?.value && typeof saleToast.value === "object" ? saleToast.value as Record<string, unknown> : {};
    const productIds = Array.isArray(rawSaleToast.product_ids) ? [...new Set(rawSaleToast.product_ids.filter((id): id is string => typeof id === "string" && id.length > 0))].slice(0, 30) : [];
    let saleToastProducts: { id: string; name: string; slug: string; price: number; compare_at_price: number | null; image_url: string }[] = [];
    if (rawSaleToast.enabled === true && productIds.length) {
      const { data: selectedProducts, error: selectedProductsError } = await db
        .from("products")
        .select("id,name,slug,price,compare_at_price,product_images(storage_path,sort_order)")
        .eq("status", "active")
        .in("id", productIds);
      if (selectedProductsError) throw selectedProductsError;
      const byId = new Map((selectedProducts ?? []).map((product: any) => [product.id, product]));
      saleToastProducts = productIds.map((id) => byId.get(id)).filter(Boolean).map((product: any) => ({
        id: product.id,
        name: product.name,
        slug: product.slug,
        price: Number(product.price || 0),
        compare_at_price: product.compare_at_price == null ? null : Number(product.compare_at_price),
        image_url: [...(product.product_images || [])].sort((a: any, b: any) => Number(a.sort_order || 0) - Number(b.sort_order || 0))[0]?.storage_path || "",
      }));
    }
    return NextResponse.json({
      storefront: { ...storefrontDefaults, ...(storefront?.value && typeof storefront.value === "object" ? storefront.value : {}) },
      payment: { ...paymentDefaults, ...(payment?.value && typeof payment.value === "object" ? payment.value : {}) },
      banners: banners ?? [],
      brands: Array.isArray(brands?.value) ? brands.value.filter((x: any) => x && x.is_active !== false) : [],
      appearance: { ...appearanceDefaults, ...(appearance?.value && typeof appearance.value === "object" ? appearance.value : {}) },
      loading: { ...loadingDefaults, ...(loading?.value && typeof loading.value === "object" ? loading.value : {}) },
      sale_toast: { ...saleToastDefaults, ...rawSaleToast, product_ids: productIds, products: saleToastProducts },
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (error) {
    console.error("[storefront settings]", error);
    return NextResponse.json({ error: "Could not load store settings." }, { status: 503 });
  }
}
