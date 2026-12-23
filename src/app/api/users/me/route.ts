import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { destroySession, getCurrentUser, logAudit } from "@/lib/auth";
import { deleteAccountCascade } from "@/lib/account-deletion";
import { MAX_SOCIAL_LINKS, normalizeSocialUrl, parseSocialLinks, type SocialLink } from "@/lib/social-links";
import { AD_CONSENT_VERSION } from "@/lib/ads";
import { isSupportedFundCurrency } from "@/lib/fx";
import { validCategoryIds } from "@/lib/ad-taxonomy";

/**
 * The signed-in account, including notification preferences.
 *
 * `/api/auth/me` is the shell's hydrate endpoint and is deliberately lean. This one
 * exists so a page that needs the stored preferences (Settings → Notifications) can
 * read them without inventing a second endpoint per preference group.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  const row = await db.get<Record<string, unknown>>(
    `SELECT id, username, email, display_name, bio, location, website, avatar_url, cover_url,
            COALESCE(social_links, '[]') as social_links,
            COALESCE(gender, '') as gender, COALESCE(birth_date, '') as birth_date,
            COALESCE(personalized_ads, 1) as personalized_ads, COALESCE(share_precise_location, 0) as share_precise_location, COALESCE(ad_consent_at, 0) as ad_consent_at, COALESCE(ad_consent_version, '') as ad_consent_version,
            COALESCE(billing_currency, 'USD') as billing_currency, COALESCE(business_name, '') as business_name, COALESCE(tax_id, '') as tax_id, COALESCE(billing_country, '') as billing_country,
            COALESCE(kyb_status, '') as kyb_status, COALESCE(kyb_business, '') as kyb_business, COALESCE(kyb_registration, '') as kyb_registration, COALESCE(kyb_submitted_at, 0) as kyb_submitted_at,
            COALESCE(ads_on_my_content, 1) as ads_on_my_content, COALESCE(ad_blocked_categories, '') as ad_blocked_categories,
            role, is_verified, COALESCE(pro_until, 0) as pro_until, is_private, COALESCE(require_group_approval, 1) as require_group_approval, COALESCE(tips_enabled, 0) as tips_enabled, data_saver, created_at,
            COALESCE(notify_enabled, 1) as notify_enabled,
            COALESCE(notify_social, 1) as notify_social,
            COALESCE(notify_messages, 1) as notify_messages,
            COALESCE(notify_money, 1) as notify_money,
            COALESCE(notify_marketing, 0) as notify_marketing
     FROM users WHERE id = ?`,
    user.id
  );

  return NextResponse.json({ user: row ? { ...row, social_links: parseSocialLinks(row.social_links) } : null });
}

/** Full ISO date (YYYY-MM-DD), real calendar day, 1900+, not in the future. */
function isValidBirthDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  if (Number.isNaN(t)) return false;
  return Number(s.slice(0, 4)) >= 1900 && t <= Date.now();
}

export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const displayName = body.display_name !== undefined ? String(body.display_name).trim().slice(0, 50) : user.display_name;
  const bio = body.bio !== undefined ? String(body.bio).trim().slice(0, 280) : user.bio;
  const location = body.location !== undefined ? String(body.location).trim().slice(0, 80) : user.location;
  const website = body.website !== undefined ? String(body.website).trim().slice(0, 150) : user.website;
  // Social links: validated + normalized here so every reader (profile view,
  // public landing, QR flows) can trust exactly what is stored.
  const rawGender = body.gender !== undefined ? String(body.gender).trim().toLowerCase() : String((user as { gender?: string }).gender || "");
  const gender = rawGender === "female" || rawGender === "male" || rawGender === "other" ? rawGender : "";
  const birthDateIn =
    body.birth_date !== undefined ? String(body.birth_date).trim() : String((user as { birth_date?: string }).birth_date || "");
  const birthDate = isValidBirthDate(birthDateIn) ? birthDateIn : "";
  const personalizedAds =
    body.personalized_ads !== undefined
      ? body.personalized_ads
        ? 1
        : 0
      : Number((user as { personalized_ads?: number }).personalized_ads ?? 1);
  let adConsentAt = Number((user as { ad_consent_at?: number }).ad_consent_at || 0);
  let adConsentVersion = String((user as { ad_consent_version?: string }).ad_consent_version || "");
  if (body.ad_consent !== undefined) {
    if (body.ad_consent) {
      adConsentAt = Date.now();
      adConsentVersion = AD_CONSENT_VERSION;
    } else {
      adConsentAt = 0;
      adConsentVersion = "";
    }
  }
  // Browser-GPS consent, same shape as the ad-consent columns: a boolean in,
  // a 0/1 column out. The telemetry endpoint re-checks it server-side before
  // storing GPS coordinates; Cloudflare's IP-derived cf snapshot is separate.
  const sharePrecise =
    body.share_precise_location !== undefined
      ? body.share_precise_location
        ? 1
        : 0
      : Number((user as { share_precise_location?: number }).share_precise_location ?? 0);
  const billingCurrencyRaw = body.billing_currency !== undefined ? String(body.billing_currency).trim().toUpperCase() : String((user as { billing_currency?: string }).billing_currency || "USD");
  const billingCurrency = isSupportedFundCurrency(billingCurrencyRaw) ? billingCurrencyRaw : "USD";
  const businessName = body.business_name !== undefined ? String(body.business_name).trim().slice(0, 150) : String((user as { business_name?: string }).business_name || "");
  const taxId = body.tax_id !== undefined ? String(body.tax_id).trim().slice(0, 60) : String((user as { tax_id?: string }).tax_id || "");
  const billingCountry = body.billing_country !== undefined ? String(body.billing_country).trim().slice(0, 60) : String((user as { billing_country?: string }).billing_country || "");
  let kybStatus = String((user as { kyb_status?: string }).kyb_status || "");
  let kybBusiness = String((user as { kyb_business?: string }).kyb_business || "");
  let kybRegistration = String((user as { kyb_registration?: string }).kyb_registration || "");
  let kybSubmittedAt = Number((user as { kyb_submitted_at?: number }).kyb_submitted_at || 0);
  if (body.kyb && typeof body.kyb === "object") {
    const k = body.kyb as { business?: unknown; registration?: unknown };
    kybBusiness = String(k.business || "").trim().slice(0, 150);
    kybRegistration = String(k.registration || "").trim().slice(0, 80);
    if (kybBusiness && kybRegistration) {
      kybStatus = "pending";
      kybSubmittedAt = Date.now();
    }
  }
  const adsOnMyContent =
    body.ads_on_my_content !== undefined
      ? body.ads_on_my_content
        ? 1
        : 0
      : Number((user as { ads_on_my_content?: number }).ads_on_my_content ?? 1);
  const adBlockedCategories =
    body.ad_blocked_categories !== undefined
      ? validCategoryIds(
          Array.isArray(body.ad_blocked_categories)
            ? body.ad_blocked_categories.map((x: unknown) => String(x))
            : String(body.ad_blocked_categories || "").split(",")
        ).join(",")
      : String((user as { ad_blocked_categories?: string }).ad_blocked_categories || "");
  let socialLinksJson = String((user as { social_links?: string }).social_links ?? "[]");
  if (body.social_links !== undefined) {
    const incoming = Array.isArray(body.social_links) ? body.social_links : [];
    const cleaned: SocialLink[] = [];
    for (const item of incoming.slice(0, MAX_SOCIAL_LINKS)) {
      const rec = (item || {}) as { url?: unknown; label?: unknown };
      const url = normalizeSocialUrl(String(rec.url ?? ""));
      if (!url || cleaned.some((l) => l.url === url)) continue;
      cleaned.push({ url, label: String(rec.label ?? "").trim().slice(0, 40) });
    }
    socialLinksJson = JSON.stringify(cleaned);
  }
  const avatarUrl = body.avatar_url !== undefined ? String(body.avatar_url).trim().slice(0, 300) : user.avatar_url;
  const coverUrl = body.cover_url !== undefined ? String(body.cover_url).trim().slice(0, 300) : user.cover_url;
  const isPrivate = body.is_private !== undefined ? (body.is_private ? 1 : 0) : user.is_private;
  const requireGroupApproval =
    body.require_group_approval !== undefined
      ? (body.require_group_approval ? 1 : 0)
      : Number((user as { require_group_approval?: number }).require_group_approval ?? 1);
  const tipsEnabled =
    body.tips_enabled !== undefined
      ? (body.tips_enabled ? 1 : 0)
      : Number((user as { tips_enabled?: number }).tips_enabled ?? 0);
  const dataSaver = body.data_saver !== undefined ? (body.data_saver ? 1 : 0) : user.data_saver;
  // Notification preferences. `undefined` means "leave as is" — a PATCH that only
  // changes the theme's sibling settings must not silently re-enable everything.
  const notifyCols = ["notify_enabled", "notify_social", "notify_messages", "notify_money", "notify_marketing"] as const;
  const notifySet: Record<string, number> = {};
  for (const col of notifyCols) {
    if (body[col] !== undefined) notifySet[col] = body[col] ? 1 : 0;
  }
  const notifySql = Object.keys(notifySet).length
    ? ", " + Object.keys(notifySet).map((c) => `${c} = ?`).join(", ")
    : "";
  const notifyParams = Object.values(notifySet);
  // Return the new state with every PATCH, so the client never has to guess what the
  // server stored (it used to re-fetch or, worse, assume success).
  const notifySelect =
    ", COALESCE(notify_enabled, 1) as notify_enabled, COALESCE(notify_social, 1) as notify_social, " +
    "COALESCE(notify_messages, 1) as notify_messages, COALESCE(notify_money, 1) as notify_money, " +
    "COALESCE(notify_marketing, 0) as notify_marketing";

  const db = await getDb();
  let newUsername = user.username;
  let newUsernameUpdatedAt: number | null = null;

  if (body.username !== undefined) {
    const candidate = String(body.username)
      .trim()
      .toLowerCase()
      .replace(/^@/, "")
      .replace(/[^a-z0-9_]/g, "");
    if (candidate !== user.username) {
      if (candidate.length < 3 || candidate.length > 20) {
        return NextResponse.json(
          { error: "Username must be 3–20 characters (letters, numbers, underscores only)." },
          { status: 400 }
        );
      }
      const meta = await db.get<{ username_updated_at?: number }>(
        "SELECT username_updated_at FROM users WHERE id = ?",
        user.id
      );
      const lastChanged = Number(meta?.username_updated_at || 0);
      const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
      if (lastChanged > 0 && Date.now() - lastChanged < SEVEN_DAYS_MS) {
        const daysLeft = Math.ceil((SEVEN_DAYS_MS - (Date.now() - lastChanged)) / (24 * 60 * 60 * 1000));
        return NextResponse.json(
          { error: `You can change your @username again in ${daysLeft} day${daysLeft > 1 ? "s" : ""}.` },
          { status: 429 }
        );
      }
      const existing = await db.get("SELECT id FROM users WHERE username = ? AND id != ?", candidate, user.id);
      if (existing) {
        const base = candidate.slice(0, 14);
        const candidates = [
          `${base}_${Math.floor(10 + Math.random() * 89)}`,
          `${base}_official`,
          `the_${base}`,
          `${base}_${Math.floor(100 + Math.random() * 899)}`,
          `${base}_ng`,
        ].map((s) => s.slice(0, 20));
        const suggestions: string[] = [];
        for (const s of candidates) {
          const taken = await db.get("SELECT id FROM users WHERE username = ?", s);
          if (!taken) suggestions.push(s);
          if (suggestions.length >= 3) break;
        }
        return NextResponse.json(
          { error: `Username @${candidate} is already taken.`, suggestions },
          { status: 409 }
        );
      }
      newUsername = candidate;
      newUsernameUpdatedAt = Date.now();
    }
  }

  if (newUsernameUpdatedAt !== null) {
    await db.run(
      `UPDATE users
       SET username = ?, username_updated_at = ?, display_name = ?, bio = ?, location = ?, website = ?, avatar_url = ?, cover_url = ?, social_links = ?, gender = ?, birth_date = ?, personalized_ads = ?, ad_consent_at = ?, ad_consent_version = ?,
           billing_currency = ?, business_name = ?, tax_id = ?, billing_country = ?, kyb_status = ?, kyb_business = ?, kyb_registration = ?, kyb_submitted_at = ?,
           ads_on_my_content = ?, ad_blocked_categories = ?,
           is_private = ?, require_group_approval = ?, tips_enabled = ?, data_saver = ?, share_precise_location = ?, updated_at = ?${notifySql}
       WHERE id = ?`,
      newUsername,
      newUsernameUpdatedAt,
      displayName || newUsername,
      bio,
      location,
      website,
      avatarUrl,
      coverUrl,
      socialLinksJson,
      gender,
      birthDate,
      personalizedAds,
      adConsentAt,
      adConsentVersion,
      billingCurrency,
      businessName,
      taxId,
      billingCountry,
      kybStatus,
      kybBusiness,
      kybRegistration,
      kybSubmittedAt,
      adsOnMyContent,
      adBlockedCategories,
      isPrivate,
      requireGroupApproval,
      tipsEnabled,
      dataSaver,
      sharePrecise,
      Date.now(),
      ...notifyParams,
      user.id
    );
  } else {
    await db.run(
      `UPDATE users
       SET display_name = ?, bio = ?, location = ?, website = ?, avatar_url = ?, cover_url = ?, social_links = ?, gender = ?, birth_date = ?, personalized_ads = ?, ad_consent_at = ?, ad_consent_version = ?,
           billing_currency = ?, business_name = ?, tax_id = ?, billing_country = ?, kyb_status = ?, kyb_business = ?, kyb_registration = ?, kyb_submitted_at = ?,
           ads_on_my_content = ?, ad_blocked_categories = ?,
           is_private = ?, require_group_approval = ?, tips_enabled = ?, data_saver = ?, share_precise_location = ?, updated_at = ?${notifySql}
       WHERE id = ?`,
      displayName || user.username,
      bio,
      location,
      website,
      avatarUrl,
      coverUrl,
      socialLinksJson,
      gender,
      birthDate,
      personalizedAds,
      adConsentAt,
      adConsentVersion,
      billingCurrency,
      businessName,
      taxId,
      billingCountry,
      kybStatus,
      kybBusiness,
      kybRegistration,
      kybSubmittedAt,
      adsOnMyContent,
      adBlockedCategories,
      isPrivate,
      requireGroupApproval,
      tipsEnabled,
      dataSaver,
      sharePrecise,
      Date.now(),
      ...notifyParams,
      user.id
    );
  }

  if (sharePrecise === 0) {
    // Opting out DELETES browser-GPS coordinates from the dedicated fields;
    // Cloudflare IP-derived request metadata is separate from this control.
    await db.run(
      "UPDATE user_telemetry SET lat = NULL, lng = NULL, loc_accuracy = NULL, loc_at = 0 WHERE user_id = ?",
      user.id
    );
  }

  const updated = await db.get(
    `SELECT id, username, email, display_name, bio, location, website, avatar_url, cover_url,
            COALESCE(social_links, '[]') as social_links,
            COALESCE(gender, '') as gender, COALESCE(birth_date, '') as birth_date,
            COALESCE(personalized_ads, 1) as personalized_ads, COALESCE(share_precise_location, 0) as share_precise_location, COALESCE(ad_consent_at, 0) as ad_consent_at, COALESCE(ad_consent_version, '') as ad_consent_version,
            COALESCE(billing_currency, 'USD') as billing_currency, COALESCE(business_name, '') as business_name, COALESCE(tax_id, '') as tax_id, COALESCE(billing_country, '') as billing_country,
            COALESCE(kyb_status, '') as kyb_status, COALESCE(kyb_business, '') as kyb_business, COALESCE(kyb_registration, '') as kyb_registration, COALESCE(kyb_submitted_at, 0) as kyb_submitted_at,
            COALESCE(ads_on_my_content, 1) as ads_on_my_content, COALESCE(ad_blocked_categories, '') as ad_blocked_categories,
            role, is_verified, COALESCE(pro_until, 0) as pro_until, is_private, COALESCE(require_group_approval, 1) as require_group_approval, COALESCE(tips_enabled, 0) as tips_enabled, data_saver, created_at${notifySelect}
     FROM users WHERE id = ?`,
    user.id
  );

  return NextResponse.json({ user: updated ? { ...updated, social_links: parseSocialLinks(updated.social_links) } : null });
}

export async function DELETE() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Audit before the row disappears, so the deletion itself is traceable.
  await logAudit(user.id, "user.delete_account", "user", user.id, user.username);

  // D1 doesn't enforce foreign keys by default, so `DELETE FROM users` left
  // posts, messages and media behind and never touched R2. This removes the
  // content, the files, and anonymises the money records that must survive.
  const summary = await deleteAccountCascade(user.id, user.username);

  await logAudit(
    user.id,
    "user.delete_account_completed",
    "user",
    user.id,
    `${summary.mediaObjectsDeleted} media objects, ${summary.mediaObjectsFailed} failures`
  );

  await destroySession();
  return NextResponse.json({
    ok: true,
    deleted: {
      posts: summary.rowsDeleted.posts || 0,
      messages: summary.rowsDeleted.messages || 0,
      media_files: summary.mediaObjectsDeleted,
      media_failures: summary.mediaObjectsFailed,
    },
  });
}
