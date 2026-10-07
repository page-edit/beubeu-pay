import { useEffect, useRef, useState } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

// ==================================================================
// Pages de retour de paiement — /payment/success | pending | failed
//
// RÈGLE : cette page ne débloque JAMAIS rien par elle-même. Elle demande
// au backend (GET /api/payment/status + action confirmOrder qui vérifie
// Stripe côté serveur) et n'affiche « payé » que si la base le dit.
// ==================================================================

type Variant = "success" | "pending" | "failed";

/** URL du site Convex (routes HTTP : *.convex.site) dérivée de VITE_CONVEX_URL. */
function convexSiteUrl(): string | null {
  const raw = import.meta.env.VITE_CONVEX_URL as string | undefined;
  if (!raw) return null;
  return raw.replace(/^wss?:\/\//, "https://").replace(/\.convex\.cloud$/, ".convex.site");
}

function formatMoney(amount: number | undefined, currency: string | undefined): string {
  if (amount === undefined) return "—";
  const cur = (currency ?? "eur").toUpperCase();
  try {
    return new Intl.NumberFormat("fr-BE", { style: "currency", currency: cur }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${cur}`;
  }
}

const VARIANTS: Record<
  Variant,
  { title: string; pendingHint: string; icon: string; accent: string }
> = {
  success: {
    title: "Paiement confirmé",
    pendingHint: "Vérification du paiement en cours…",
    icon: "fa-solid fa-circle-check",
    accent: "#22c55e",
  },
  pending: {
    title: "Paiement en cours de confirmation",
    pendingHint: "Ton paiement est en cours de vérification par notre prestataire.",
    icon: "fa-solid fa-clock",
    accent: "#f59e0b",
  },
  failed: {
    title: "Paiement non abouti",
    pendingHint: "Vérification du paiement en cours…",
    icon: "fa-solid fa-circle-xmark",
    accent: "#ef4444",
  },
};

export default function PaymentResult({ variant }: { variant: Variant }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { isLoading: authLoading, isAuthenticated, signIn } = useAuth();

  const orderId = new URLSearchParams(location.search).get("order_id") ?? "";

  const confirmOrder = useAction(api.checkout.confirmOrder);
  const startCheckout = useAction(api.checkout.startCheckout);
  const order = useQuery(api.orders.myOrderStatus, orderId ? { orderCode: orderId } : "skip");

  const [remoteStatus, setRemoteStatus] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const attempts = useRef(0);
  const confirmInFlight = useRef(false);
  const startedAuth = useRef(false);

  // Session anonyme (aucun compte demandé) — requise pour vérifier la commande.
  useEffect(() => {
    if (!authLoading && !isAuthenticated && !startedAuth.current) {
      startedAuth.current = true;
      void signIn("anonymous").catch(() => {});
    }
  }, [authLoading, isAuthenticated, signIn]);

  // (A) Vérité serveur via le point d'entrée officiel GET /api/payment/status.
  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    const site = convexSiteUrl();
    if (site) {
      fetch(`${site}/api/payment/status?order_id=${encodeURIComponent(orderId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!cancelled && data?.ok) setRemoteStatus(data.status as string);
        })
        .catch(() => {
          /* on s'appuiera sur la query Convex */
        });
    }
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  // (B) Vérification SERVEUR via Stripe (montant, devise, commande, statut réel),
  // déclenchée depuis la page puis relancée tant que le statut est "pending".
  const runConfirm = async (manual = false) => {
    if (!orderId || !isAuthenticated || confirmInFlight.current) return;
    confirmInFlight.current = true;
    setChecking(true);
    try {
      const res = await confirmOrder({ orderCode: orderId });
      if (!res.ok && res.status === "forbidden") {
        toast.error("Cette commande n'appartient pas à cette session.");
      } else if (res.ok && res.status === "paid") {
        if (manual) toast.success("Paiement confirmé ✅");
      }
    } catch {
      if (manual) toast.error("Vérification impossible pour le moment. Réessaie.");
    } finally {
      confirmInFlight.current = false;
      setChecking(false);
    }
  };

  useEffect(() => {
    if (authLoading || !isAuthenticated || !orderId) return;
    if (order && order.status !== "pending") return;
    void runConfirm();
    // Polling : tant que « pending », on redemande la vérité au serveur.
    const id = setInterval(() => {
      attempts.current += 1;
      if (attempts.current > 12) {
        clearInterval(id);
        return;
      }
      if (!order || order.status === "pending" || order.status === undefined) void runConfirm();
    }, 4000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, isAuthenticated, orderId, order?.status]);

  const status = order?.authenticated === false ? "unauthenticated" : (order?.status ?? remoteStatus ?? null);

  // Redirection automatique vers la plateforme une fois PAYÉ confirmé.
  useEffect(() => {
    if (status !== "paid") return;
    setRedirecting(true);
    const id = setTimeout(() => navigate("/", { replace: true }), 3500);
    return () => clearTimeout(id);
  }, [status, navigate]);

  const retry = async () => {
    setChecking(true);
    try {
      const res = await startCheckout({ productKey: "premium_2m", origin: window.location.origin });
      if (res.ok && res.url) {
        const url = res.url;
        try {
          if (window.top && window.top !== window) window.top.location.assign(url);
          else window.location.assign(url);
        } catch {
          window.location.assign(url);
        }
      } else {
        toast.error(res.error ?? "Paiement indisponible pour le moment.");
        navigate("/", { replace: true });
      }
    } catch {
      toast.error("Paiement indisponible pour le moment.");
      navigate("/", { replace: true });
    } finally {
      setChecking(false);
    }
  };

  const conf = VARIANTS[variant];
  const isPaid = status === "paid";
  const isPending =
    status === "pending" || status === null || status === "unauthenticated" || status === undefined;
  const isFailed =
    status === "failed" ||
    status === "cancelled" ||
    status === "not_found" ||
    status === "forbidden";

  // Affichage final piloté par la base, jamais par l'URL.
  const accent = isPaid ? "#22c55e" : isFailed ? "#ef4444" : "#f59e0b";
  const icon = isPaid
    ? VARIANTS.success.icon
    : isFailed
      ? VARIANTS.failed.icon
      : VARIANTS.pending.icon;
  const title = isPaid
    ? "Paiement confirmé"
    : status === "refunded"
      ? "Paiement remboursé"
      : status === "not_found"
        ? "Commande introuvable"
        : status === "forbidden"
          ? "Commande non autorisée"
          : isFailed
            ? "Paiement non abouti"
            : variant === "failed"
              ? "Paiement non abouti"
              : "Paiement en cours de confirmation";

  const amountLabel = formatMoney(order?.amount, order?.currency);

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#0a0a0f",
        color: "#fff",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      <div
        role="status"
        aria-live="polite"
        style={{
          width: "100%",
          maxWidth: 460,
          background: "#111114",
          border: "1px solid rgba(255,255,255,0.08)",
          borderRadius: 20,
          padding: "34px 28px",
          textAlign: "center",
          boxShadow: "0 24px 60px rgba(0,0,0,0.5)",
        }}
      >
        <div
          style={{
            width: 76,
            height: 76,
            margin: "0 auto 18px",
            borderRadius: "50%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: `${accent}1f`,
            border: `1px solid ${accent}55`,
          }}
        >
          {isPending && !isFailed && !isPaid ? (
            <Loader2 className="animate-spin" style={{ width: 34, height: 34, color: accent }} />
          ) : (
            <i className={icon} style={{ fontSize: 32, color: accent }} />
          )}
        </div>

        <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 8 }}>{title}</h1>

        {isPaid && (
          <>
            <p style={{ color: "#a1a1aa", fontSize: 14, lineHeight: 1.6, marginBottom: 14 }}>
              Merci ! Ton paiement a été vérifié côté serveur et ton avantage est débloqué.
              <br />
              Tu vas être redirigé vers la plateforme…
            </p>
            <div
              style={{
                background: "rgba(34,197,94,0.08)",
                border: "1px solid rgba(34,197,94,0.25)",
                borderRadius: 14,
                padding: "14px 16px",
                marginBottom: 18,
                textAlign: "left",
              }}
            >
              <Row label="Produit" value={order?.productName ?? "Beubeuland Premium — 2 mois"} />
              <Row label="Montant payé" value={amountLabel} />
              <Row label="Commande" value={order?.orderCode ?? orderId} mono />
              <Row
                label="Avantage"
                value={
                  order?.entitlement?.status === "active"
                    ? `Actif jusqu'au ${new Date(order.entitlement.expiresAt).toLocaleDateString("fr-FR")}`
                    : "Activé"
                }
                last
              />
            </div>
          </>
        )}

        {isPending && (
          <p style={{ color: "#a1a1aa", fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>
            {conf.pendingHint}
            <br />
            <span style={{ color: "#71717a", fontSize: 12 }}>
              Ne ferme pas cette page : la confirmation arrive automatiquement.
            </span>
          </p>
        )}

        {isFailed && (
          <p style={{ color: "#a1a1aa", fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>
            {status === "cancelled"
              ? "Le paiement a été annulé : rien n'a été débloqué."
              : status === "not_found"
                ? "Aucune commande ne correspond à cet identifiant."
                : status === "forbidden"
                  ? "Cette commande appartient à une autre session."
                  : "Le paiement a échoué : rien n'a été débloqué."}
            <br />
            Tu peux réessayer quand tu veux.
          </p>
        )}

        {status === "refunded" && (
          <p style={{ color: "#a1a1aa", fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>
            Ce paiement a été remboursé et l'avantage associé a été révoqué.
          </p>
        )}

        {status === "unauthenticated" && (
          <p style={{ color: "#a1a1aa", fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>
            Connexion en cours… La vérification du paiement démarre dans un instant.
          </p>
        )}

        {order?.authenticated === false && (
          <p style={{ color: "#f87171", fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>
            Cette commande n'appartient pas à cette session.
          </p>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {isPaid && (
            <button
              className="orange-btn"
              type="button"
              onClick={() => navigate("/", { replace: true })}
            >
              <i className="fa-solid fa-play" /> Accéder au contenu premium
            </button>
          )}

          {!isPaid && (
            <button
              className="orange-btn"
              type="button"
              disabled={checking}
              onClick={() => void runConfirm(true)}
              style={{ opacity: checking ? 0.7 : 1 }}
            >
              {checking ? (
                <>
                  <Loader2 className="animate-spin" style={{ width: 15, height: 15 }} /> Vérification…
                </>
              ) : (
                <>
                  <i className="fa-solid fa-rotate" /> Re-vérifier le paiement
                </>
              )}
            </button>
          )}

          {isFailed && (
            <button
              className="orange-btn"
              type="button"
              disabled={checking}
              onClick={() => void retry()}
              style={{ background: "linear-gradient(135deg,#f97316,#e84300)" }}
            >
              <i className="fa-solid fa-credit-card" /> Réessayer le paiement
            </button>
          )}

          <button
            type="button"
            onClick={() => navigate("/", { replace: true })}
            style={{
              background: "rgba(255,255,255,0.06)",
              border: "1px solid rgba(255,255,255,0.12)",
              color: "#e4e4e7",
              borderRadius: 30,
              padding: "12px 18px",
              fontWeight: 600,
              fontSize: 14,
              cursor: "pointer",
            }}
          >
            Retour à la plateforme
          </button>
        </div>

        <p style={{ color: "#52525b", fontSize: 11, marginTop: 18, lineHeight: 1.5 }}>
          Confirmation effectuée côté serveur à partir du prestataire de paiement.
          Aucune donnée bancaire n'est stockée par Beubeuland.
          {redirecting ? " Redirection automatique…" : ""}
        </p>
      </div>
    </div>
  );
}

function Row({
  label,
  value,
  mono,
  last,
}: {
  label: string;
  value: string;
  mono?: boolean;
  last?: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        gap: 12,
        padding: last ? "6px 0 0" : "6px 0",
        borderBottom: last ? "none" : "1px solid rgba(255,255,255,0.06)",
        fontSize: 13,
      }}
    >
      <span style={{ color: "#71717a" }}>{label}</span>
      <span
        style={{
          color: "#e4e4e7",
          fontWeight: 600,
          fontFamily: mono ? "monospace" : undefined,
          overflow: "hidden",
          textOverflow: "ellipsis",
          maxWidth: 230,
        }}
      >
        {value}
      </span>
    </div>
  );
}
