"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BadgeCheck,
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2,
  Package,
  Plus,
  Store,
  Trash2,
  X,
} from "lucide-react";

type BrowseProduct = {
  id: string;
  title: string;
  description: string;
  price_cents: number;
  delivery_type: "file" | "link";
  store_name: string;
  store_handle: string;
  seller_username: string;
  seller_name: string;
  seller_verified: number;
  sale_count: number;
  owned: boolean;
};

type MyProduct = {
  id: string;
  title: string;
  description: string;
  price_cents: number;
  delivery_type: "file" | "link";
  active: number;
};

type MyOrder = {
  order_id: string;
  amount_cents: number;
  created_at: number;
  title: string;
  description: string;
  delivery_type: "file" | "link";
  download_url: string | null;
  delivery_link: string | null;
  confirmed_at: number | null;
  escrow_cents: number;
  store_name: string;
  seller_username: string;
};

const fmtUsd = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

export default function StoreModal({
  dark,
  onClose,
  showToast,
  storeHandle = null,
}: {
  dark: boolean;
  onClose: () => void;
  showToast: (msg: string) => void;
  /** When set, the Browse tab is scoped to this storefront (e.g. opened from a group chat). */
  storeHandle?: string | null;
}) {
  const [tab, setTab] = useState<"browse" | "sell" | "purchases">("browse");

  const cardBg = dark ? "bg-zinc-900/95 border-zinc-800" : "bg-white border-zinc-200";
  const panelBg = dark ? "bg-[#111b21] border-zinc-800" : "bg-[#f7f7f5] border-zinc-200";
  const inputBg = dark
    ? "bg-zinc-800/80 border-zinc-700 text-zinc-100 placeholder-zinc-500"
    : "bg-white border-zinc-300 text-zinc-900 placeholder-zinc-400";
  const subtleText = dark ? "text-zinc-400" : "text-zinc-500";

  // ── Purchases ──────────────────────────────────────────────────────────────
  const [orders, setOrders] = useState<MyOrder[]>([]);
  const [ordersLoaded, setOrdersLoaded] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    try {
      const res = await fetch("/api/stores/orders", { credentials: "same-origin" });
      if (res.ok) setOrders((await res.json()).orders || []);
    } catch {
      // offline
    } finally {
      setOrdersLoaded(true);
    }
  }, []);

  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const confirmDelivery = useCallback(
    async (orderId: string, title: string) => {
      const ok = window.confirm(
        `Confirm you received “${title}”?\n\nThis marks the sale final — digital products can't be refunded after delivery. Make sure you have the file saved.`
      );
      if (!ok) return;
      setConfirmingId(orderId);
      try {
        const res = await fetch(`/api/stores/orders/${orderId}/confirm`, { method: "POST" });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          showToast(d.error || "Could not confirm delivery");
          return;
        }
        showToast("Delivery confirmed — thank you!");
        await loadOrders();
      } finally {
        setConfirmingId(null);
      }
    },
    [loadOrders, showToast]
  );

  const copyLink = useCallback(
    async (orderId: string, link: string) => {
      try {
        await navigator.clipboard.writeText(link);
        setCopiedId(orderId);
        showToast("Link copied");
        window.setTimeout(() => setCopiedId(null), 1500);
      } catch {
        showToast("Could not copy — long-press to select the link");
      }
    },
    [showToast]
  );


  // ── Browse ────────────────────────────────────────────────────────────────
  const [products, setProducts] = useState<BrowseProduct[]>([]);
  const [browseLoading, setBrowseLoading] = useState(true);
  const [confirmBuyId, setConfirmBuyId] = useState<string | null>(null);
  const [buyingId, setBuyingId] = useState<string | null>(null);
  const [scopedStore, setScopedStore] = useState<string | null>(storeHandle);

  useEffect(() => {
    setScopedStore(storeHandle);
  }, [storeHandle]);

  const loadProducts = useCallback(async () => {
    setBrowseLoading(true);
    try {
      const url = scopedStore ? `/api/stores/products?store=${encodeURIComponent(scopedStore)}` : "/api/stores/products";
      const res = await fetch(url, { credentials: "same-origin" });
      if (res.ok) setProducts((await res.json()).products || []);
    } catch {
      // offline — keep whatever we had
    } finally {
      setBrowseLoading(false);
    }
  }, [scopedStore]);

  const buy = useCallback(
    async (p: BrowseProduct) => {
      setBuyingId(p.id);
      try {
        const res = await fetch(`/api/stores/products/${p.id}/purchase`, {
          method: "POST",
          credentials: "same-origin",
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          showToast(data.alreadyOwned ? "You already own this product" : `Purchased “${p.title}” — it's in your purchases`);
          setConfirmBuyId(null);
          setProducts((prev) => prev.map((x) => (x.id === p.id ? { ...x, owned: true, sale_count: x.sale_count + (data.alreadyOwned ? 0 : 1) } : x)));
          void loadOrders();
          setTab("purchases");
        } else {
          showToast(data.error || "Purchase failed");
        }
      } catch {
        showToast("Purchase failed — check your connection");
      } finally {
        setBuyingId(null);
      }
    },
    [showToast, loadOrders]
  );

  // ── My store ───────────────────────────────────────────────────────────────
  const [myStore, setMyStore] = useState<{ id: string; handle: string; name: string; description: string } | null>(null);
  const [myStoreLoaded, setMyStoreLoaded] = useState(false);
  const [myProducts, setMyProducts] = useState<MyProduct[]>([]);
  const [myStats, setMyStats] = useState({
    orders: 0,
    earned_cents: 0,
    escrow_cents: 0,
    escrow_orders: 0,
    next_release_at: null as number | null,
  });
  const [storeName, setStoreName] = useState("");
  const [storeDesc, setStoreDesc] = useState("");
  const [creatingStore, setCreatingStore] = useState(false);

  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newPrice, setNewPrice] = useState("");
  const [deliveryType, setDeliveryType] = useState<"file" | "link">("file");
  const [deliveryLink, setDeliveryLink] = useState("");
  const [fileMediaId, setFileMediaId] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [addingProduct, setAddingProduct] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadMyStore = useCallback(async () => {
    try {
      const res = await fetch("/api/stores/me", { credentials: "same-origin" });
      if (res.ok) {
        const data = await res.json();
        setMyStore(data.store || null);
        setMyProducts(data.products || []);
        setMyStats(data.stats || { orders: 0, earned_cents: 0 });
      }
    } catch {
      // offline
    } finally {
      setMyStoreLoaded(true);
    }
  }, []);

  const createStore = useCallback(async () => {
    const name = storeName.trim();
    if (name.length < 2) return showToast("Store name must be at least 2 characters");
    setCreatingStore(true);
    try {
      const res = await fetch("/api/stores", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ name, description: storeDesc.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(`Your store “${data.store.name}” is live!`);
        setStoreName("");
        setStoreDesc("");
        void loadMyStore();
      } else {
        showToast(data.error || "Could not create store");
      }
    } catch {
      showToast("Could not create store — check your connection");
    } finally {
      setCreatingStore(false);
    }
  }, [storeName, storeDesc, showToast, loadMyStore]);

  const uploadFile = useCallback(
    async (file: File) => {
      setUploading(true);
      setFileName(file.name);
      try {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("purpose", "store");
        const res = await fetch("/api/media/upload", {
          method: "POST",
          credentials: "same-origin",
          body: fd,
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.asset?.id) {
          setFileMediaId(data.asset.id);
          showToast("File uploaded — it will be delivered automatically after purchase");
        } else {
          setFileName(null);
          showToast(data.error || "Upload failed");
        }
      } catch {
        setFileName(null);
        showToast("Upload failed — check your connection");
      } finally {
        setUploading(false);
      }
    },
    [showToast]
  );

  const addProduct = useCallback(async () => {
    const title = newTitle.trim();
    const priceCents = Math.round(Number(newPrice) * 100);
    if (title.length < 2) return showToast("Give your product a title");
    if (!Number.isFinite(priceCents) || priceCents < 0) return showToast("Enter a valid price (0 for free)");
    if (deliveryType === "file" && !fileMediaId) return showToast("Upload the file first");
    if (deliveryType === "link" && deliveryLink.trim().length < 3) return showToast("Enter the link or access key buyers receive");

    setAddingProduct(true);
    try {
      const res = await fetch("/api/stores/me/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          title,
          description: newDesc.trim(),
          priceCents,
          deliveryType,
          fileMediaId,
          deliveryLink: deliveryType === "link" ? deliveryLink.trim() : "",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(`“${title}” is listed in your store`);
        setNewTitle("");
        setNewDesc("");
        setNewPrice("");
        setDeliveryLink("");
        setFileMediaId(null);
        setFileName(null);
        void loadMyStore();
        void loadProducts();
      } else {
        showToast(data.error || "Could not list product");
      }
    } catch {
      showToast("Could not list product — check your connection");
    } finally {
      setAddingProduct(false);
    }
  }, [newTitle, newDesc, newPrice, deliveryType, fileMediaId, deliveryLink, showToast, loadMyStore, loadProducts]);

  const removeProduct = useCallback(
    async (id: string) => {
      try {
        const res = await fetch(`/api/stores/me/products/${id}`, {
          method: "DELETE",
          credentials: "same-origin",
        });
        if (res.ok) {
          setMyProducts((prev) => prev.filter((p) => p.id !== id));
          showToast("Product removed from your store");
          void loadProducts();
        } else {
          showToast("Could not remove product");
        }
      } catch {
        showToast("Could not remove product");
      }
    },
    [showToast, loadProducts]
  );

  useEffect(() => {
    void loadProducts();
    void loadMyStore();
    void loadOrders();
  }, [loadProducts, loadMyStore, loadOrders]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex flex-col sm:items-center sm:justify-center justify-end"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Kora Store"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-lg h-[100dvh] sm:h-[82vh] pt-[env(safe-area-inset-top)] sm:pt-0 sm:rounded-2xl rounded-none border-0 sm:border flex flex-col overflow-hidden ${panelBg}`}
      >
        {/* Header */}
        <div className="shrink-0 px-4 pt-4 pb-3 border-b border-zinc-800/60 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-600/20 text-emerald-400 flex items-center justify-center">
              <Store className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold leading-tight">Kora Store</h2>
              <p className={`text-[10px] ${subtleText}`}>
                {scopedStore ? (
                  <>Storefront · <span className="text-amber-400">@{scopedStore}</span></>
                ) : (
                  "Digital products · auto-delivered after payment"
                )}
              </p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close store" className="p-2 rounded-xl hover:bg-zinc-800/60">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="shrink-0 px-4 pt-2.5 flex items-center gap-1.5">
          {(
            [
              ["browse", "Browse"],
              ["sell", "My Store"],
              ["purchases", "Purchases"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`px-3 py-1.5 rounded-full text-[11px] font-bold transition ${
                tab === key ? "bg-emerald-600 text-white" : `${subtleText} hover:text-emerald-400`
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
          {tab === "browse" && (
            <>
              {scopedStore && (
                <div className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 ${dark ? "border-amber-500/30 bg-amber-500/5" : "border-amber-200 bg-amber-50"}`}>
                  <p className="text-[11px] font-semibold text-amber-500 truncate">
                    Showing products from @{scopedStore}
                  </p>
                  <button
                    onClick={() => setScopedStore(null)}
                    className="text-[10px] font-bold text-amber-500 hover:text-amber-400 underline shrink-0"
                  >
                    All stores
                  </button>
                </div>
              )}
              {browseLoading ? (
                [1, 2, 3].map((n) => (
                  <div key={n} className={`h-24 rounded-2xl border animate-pulse ${cardBg}`} />
                ))
              ) : products.length === 0 ? (
                <div className="text-center py-14 space-y-2">
                  <Package className="w-8 h-8 mx-auto opacity-40" />
                  <p className="text-sm font-semibold">No products yet</p>
                  <p className={`text-xs ${subtleText}`}>Be the first — open My Store and list a digital product.</p>
                </div>
              ) : (
                products.map((p) => (
                  <div key={p.id} className={`rounded-2xl border p-3 ${cardBg}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-sm font-bold truncate">{p.title}</h3>
                          {p.delivery_type === "file" ? (
                            <Download className="w-3 h-3 shrink-0 opacity-60" />
                          ) : (
                            <Link2 className="w-3 h-3 shrink-0 opacity-60" />
                          )}
                        </div>
                        <p className={`text-[10px] ${subtleText}`}>
                          {p.store_name} @{p.store_handle} · {p.sale_count} sold
                        </p>
                        {p.description && <p className="text-[11px] mt-1 line-clamp-2">{p.description}</p>}
                        <p className="text-[10px] mt-1 opacity-70">
                          by {p.seller_name} {p.seller_verified ? "✓" : ""}
                        </p>
                      </div>
                      <div className="shrink-0 text-right space-y-1.5">
                        <div className="text-sm font-black tabular-nums text-emerald-400">{fmtUsd(p.price_cents)}</div>
                        {p.owned ? (
                          <button
                            onClick={() => setTab("purchases")}
                            className="px-2.5 py-1.5 rounded-lg text-[10px] font-bold bg-emerald-600/15 text-emerald-400 flex items-center gap-1"
                          >
                            <Check className="w-3 h-3" /> Owned
                          </button>
                        ) : confirmBuyId === p.id ? (
                          <button
                            disabled={buyingId === p.id}
                            onClick={() => void buy(p)}
                            className="px-2.5 py-1.5 rounded-lg text-[10px] font-bold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60"
                          >
                            {buyingId === p.id ? "Paying…" : `Confirm ${fmtUsd(p.price_cents)}`}
                          </button>
                        ) : (
                          <button
                            onClick={() => setConfirmBuyId(p.id)}
                            className="px-3 py-1.5 rounded-lg text-[10px] font-bold bg-emerald-600 text-white hover:bg-emerald-500"
                          >
                            Buy
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </>
          )}

          {tab === "sell" && (
            <>
              {!myStoreLoaded ? (
                <div className={`h-32 rounded-2xl border animate-pulse ${cardBg}`} />
              ) : !myStore ? (
                /* ── Create store ── */
                <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                  <div>
                    <h3 className="text-sm font-bold">Open your digital store</h3>
                    <p className={`text-[11px] ${subtleText}`}>Sell eBooks, templates, presets, audio, courses… Buyers get the product automatically right after payment.</p>
                  </div>
                  <input
                    value={storeName}
                    onChange={(e) => setStoreName(e.target.value)}
                    maxLength={60}
                    placeholder="Store name (e.g. Azani Digital)"
                    className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                  />
                  <textarea
                    value={storeDesc}
                    onChange={(e) => setStoreDesc(e.target.value)}
                    maxLength={280}
                    rows={2}
                    placeholder="What do you sell? (optional)"
                    className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                  />
                  <button
                    onClick={() => void createStore()}
                    disabled={creatingStore}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold disabled:opacity-60"
                  >
                    {creatingStore ? "Opening…" : "Create my store"}
                  </button>
                </div>
              ) : (
                /* ── Manage my store ── */
                <>
                  <div className={`rounded-2xl border p-4 ${cardBg}`}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold flex items-center gap-1.5">
                          {myStore.name}
                          <BadgeCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                        </h3>
                        <p className={`text-[10px] ${subtleText}`}>kora.store/{myStore.handle}</p>
                        {myStore.description && <p className="text-[11px] mt-1">{myStore.description}</p>}
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-base font-black tabular-nums text-emerald-400">{fmtUsd(myStats.earned_cents)}</div>
                        <div className={`text-[9px] uppercase tracking-wide ${subtleText}`}>earned · {myStats.orders} sold</div>
                        {myStats.escrow_cents > 0 && (
                          <div className={`text-[9px] mt-0.5 ${subtleText}`}>
                            {fmtUsd(myStats.escrow_cents)} in escrow
                            {myStats.next_release_at ? ` · releases ${new Date(myStats.next_release_at).toLocaleDateString()}` : ""}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Add product */}
                  <div className={`rounded-2xl border p-4 space-y-2.5 ${cardBg}`}>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                      <Plus className="w-3.5 h-3.5" /> List a digital product
                    </h4>
                    <input
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      maxLength={120}
                      placeholder="Product title"
                      className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                    />
                    <textarea
                      value={newDesc}
                      onChange={(e) => setNewDesc(e.target.value)}
                      maxLength={500}
                      rows={2}
                      placeholder="What the buyer gets (optional)"
                      className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                    />
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold opacity-70">$</span>
                      <input
                        value={newPrice}
                        onChange={(e) => setNewPrice(e.target.value)}
                        inputMode="decimal"
                        placeholder="Price (0 = free)"
                        className={`flex-1 rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => setDeliveryType("file")}
                        className={`flex-1 px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1.5 transition ${
                          deliveryType === "file" ? "border-emerald-500 text-emerald-400 bg-emerald-600/10" : `${subtleText} ${dark ? "border-zinc-700" : "border-zinc-300"}`
                        }`}
                      >
                        <Download className="w-3.5 h-3.5" /> File download
                      </button>
                      <button
                        onClick={() => setDeliveryType("link")}
                        className={`flex-1 px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1.5 transition ${
                          deliveryType === "link" ? "border-emerald-500 text-emerald-400 bg-emerald-600/10" : `${subtleText} ${dark ? "border-zinc-700" : "border-zinc-300"}`
                        }`}
                      >
                        <Link2 className="w-3.5 h-3.5" /> Link / access key
                      </button>
                    </div>

                    {deliveryType === "file" ? (
                      <div>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept=".pdf,.zip,.epub,application/pdf,application/zip,application/epub+zip,audio/*,video/mp4,video/webm,image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void uploadFile(f);
                          }}
                        />
                        <button
                          onClick={() => fileInputRef.current?.click()}
                          disabled={uploading}
                          className={`w-full rounded-xl border border-dashed px-3 py-3 text-[11px] font-semibold flex items-center justify-center gap-2 transition ${
                            fileMediaId ? "border-emerald-500 text-emerald-400" : `${dark ? "border-zinc-700" : "border-zinc-300"} ${subtleText} hover:text-emerald-400`
                          }`}
                        >
                          {uploading ? (
                            "Uploading…"
                          ) : fileMediaId ? (
                            <>
                              <Check className="w-4 h-4" /> {fileName}
                            </>
                          ) : (
                            <>
                              <Plus className="w-4 h-4" /> Upload PDF / ZIP / EPUB / media (max 25MB)
                            </>
                          )}
                        </button>
                      </div>
                    ) : (
                      <input
                        value={deliveryLink}
                        onChange={(e) => setDeliveryLink(e.target.value)}
                        placeholder="Link or key revealed after purchase (e.g. https://… or LICENSE-KEY)"
                        className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${inputBg}`}
                      />
                    )}

                    <button
                      onClick={() => void addProduct()}
                      disabled={addingProduct || uploading}
                      className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold disabled:opacity-60"
                    >
                      {addingProduct ? "Listing…" : "List product"}
                    </button>
                  </div>

                  {/* Product list */}
                  {myProducts.length > 0 && (
                    <div className="space-y-1.5">
                      {myProducts.map((p) => (
                        <div key={p.id} className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 ${cardBg}`}>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold truncate">{p.title}</p>
                            <p className={`text-[9px] ${subtleText}`}>
                              {fmtUsd(p.price_cents)} · {p.delivery_type === "file" ? "file download" : "link/key"}
                            </p>
                          </div>
                          <button
                            onClick={() => void removeProduct(p.id)}
                            aria-label="Remove product"
                            title="Remove from store (buyers keep access)"
                            className="p-2 rounded-lg hover:bg-rose-500/10 text-rose-400 shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {tab === "purchases" && (
            <>
              {!ordersLoaded ? (
                [1, 2].map((n) => <div key={n} className={`h-20 rounded-2xl border animate-pulse ${cardBg}`} />)
              ) : orders.length === 0 ? (
                <div className="text-center py-14 space-y-2">
                  <Package className="w-8 h-8 mx-auto opacity-40" />
                  <p className="text-sm font-semibold">Nothing purchased yet</p>
                  <p className={`text-xs ${subtleText}`}>Products you buy are delivered here automatically.</p>
                </div>
              ) : (
                orders.map((o) => (
                  <div key={o.order_id} className={`rounded-2xl border p-3 ${cardBg}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold truncate">{o.title}</h3>
                        <p className={`text-[10px] ${subtleText}`}>
                          {o.store_name} · by @{o.seller_username} · {new Date(o.created_at).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="text-[11px] font-black tabular-nums text-emerald-400 shrink-0">{fmtUsd(o.amount_cents)}</div>
                    </div>
                    {o.delivery_type === "file" && o.download_url ? (
                      <a
                        href={o.download_url}
                        download
                        className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                      >
                        <Download className="w-3.5 h-3.5" /> Download
                      </a>
                    ) : o.delivery_link ? (
                      <div className={`mt-2 flex items-center gap-1.5 rounded-xl border px-2 py-1.5 ${dark ? "border-zinc-700 bg-zinc-800/60" : "border-zinc-200 bg-zinc-100"}`}>
                        <code className="flex-1 text-[10px] truncate">{o.delivery_link}</code>
                        <button
                          onClick={() => void copyLink(o.order_id, o.delivery_link!)}
                          aria-label="Copy link"
                          className="p-1.5 rounded-lg hover:bg-emerald-600/20 text-emerald-400 shrink-0"
                        >
                          {copiedId === o.order_id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                        <a
                          href={o.delivery_link}
                          target="_blank"
                          rel="noreferrer noopener"
                          aria-label="Open link"
                          className="p-1.5 rounded-lg hover:bg-emerald-600/20 text-emerald-400 shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    ) : null}

                    {o.confirmed_at ? (
                      <p className={`mt-2 text-[10px] ${subtleText}`}>
                        <Check className="w-3 h-3 inline -mt-0.5 text-emerald-500" /> Delivery confirmed —{" "}
                        {new Date(o.confirmed_at).toLocaleDateString()}
                      </p>
                    ) : (
                      <button
                        type="button"
                        disabled={confirmingId === o.order_id}
                        onClick={() => void confirmDelivery(o.order_id, o.title)}
                        className="mt-2 text-[10px] font-semibold underline underline-offset-2 text-emerald-500 hover:text-emerald-400 disabled:opacity-50"
                      >
                        {confirmingId === o.order_id ? "Confirming…" : "Got it — confirm delivery"}
                      </button>
                    )}
                  </div>
                ))
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
