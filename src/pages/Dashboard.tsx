import { useEffect, useMemo, useRef, useState } from "react";
import { loadStripe, type Stripe, type StripeElementsOptions } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { toast } from "sonner";
import { useNavigate } from "react-router";
import { useAuth } from "@/hooks/use-auth";
import {
  BadgeCheck,
  CreditCard,
  Loader2,
  Lock,
  Play,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

// Stripe.js is loaded via loadStripe() inside StripeCheckout — only once a
// publishable key has been fetched from the backend (convex/stripeConfig.ts), so we
// never call loadStripe("") which would throw "You used an empty string".

/**
 * Hook returning the Stripe publishable key exposed by the server (never the secret).
 * isLoading = still fetching · null key = not configured server-side.
 */
function useStripeConfig() {
  const config = useQuery(api.stripeConfig.get);
  return {
    publishableKey: config?.publishableKey ?? null,
    serverConfigured: config?.configured ?? null,
    isLoading: config === undefined,
  };
}

const stripePromiseCache = new Map<string, Promise<Stripe | null>>();
function getStripePromise(key: string): Promise<Stripe | null> {
  let promise = stripePromiseCache.get(key);
  if (!promise) {
    promise = loadStripe(key);
    stripePromiseCache.set(key, promise);
  }
  return promise;
}

// ---------------------------------------------------------------- helpers

/** Upload a blob to Convex storage and return its storage id. */
async function uploadToStorage(uploadUrl: string, blob: Blob): Promise<Id<"_storage">> {
  const res = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": blob.type || "application/octet-stream" },
    body: blob,
  });
  if (!res.ok) throw new Error("Échec de l'envoi du fichier");
  const json = (await res.json()) as { storageId: Id<"_storage"> };
  return json.storageId;
}

/** Capture a thumbnail frame from a video file via canvas. */
function captureThumb(file: File): Promise<Blob | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.src = url;
    const cleanup = (blob: Blob | null) => {
      URL.revokeObjectURL(url);
      resolve(blob);
    };
    video.onloadeddata = () => {
      video.currentTime = Math.min(1, (video.duration || 1) / 3);
    };
    video.onseeked = () => {
      const canvas = document.createElement("canvas");
      const ratio = video.videoHeight && video.videoWidth ? video.videoHeight / video.videoWidth : 9 / 16;
      canvas.width = 640;
      canvas.height = Math.round(640 * ratio);
      const ctx = canvas.getContext("2d");
      if (!ctx) return cleanup(null);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => cleanup(blob), "image/jpeg", 0.8);
    };
    video.onerror = () => cleanup(null);
  });
}

// ---------------------------------------------------------------- hooks

function usePremium() {
  const premium = useQuery(api.payments.myPremium);
  return { isPremium: premium === true, isLoading: premium === undefined };
}

function useIsAdmin() {
  const admin = useQuery(api.admin.isAdmin);
  return admin === true;
}

// ---------------------------------------------------------------- payment dialog

function CheckoutForm({
  clientSecret,
  email,
  reference,
  onDone,
  onCancel,
}: {
  clientSecret: string;
  email: string;
  reference: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const checkStatus = useAction(api.stripe.getIntentStatus);
  const [submitting, setSubmitting] = useState(false);
  const [awaiting3ds, setAwaiting3ds] = useState(false);

  const pollStatus = async (ref: string) => {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const res = await checkStatus({ reference: ref });
        if (res.status === "succeeded") return true;
        if (res.status === "canceled") return false;
      } catch {
        /* keep polling */
      }
    }
    return false;
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!stripe || !elements) return;
    setSubmitting(true);
    const { error, paymentIntent } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: window.location.href },
      redirect: "if_required",
    });
    if (error) {
      toast.error(error.message ?? "Le paiement a échoué.");
      setSubmitting(false);
      return;
    }
    if (paymentIntent && paymentIntent.status === "succeeded") {
      onDone();
      return;
    }
    if (paymentIntent && (paymentIntent.status === "requires_action" || paymentIntent.status === "processing")) {
      setAwaiting3ds(true);
      const ok = await pollStatus(reference);
      setAwaiting3ds(false);
      if (ok) onDone();
      else toast.error("Paiement non confirmé. Réessaie.");
    }
    setSubmitting(false);
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {awaiting3ds && (
        <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-sm text-primary">
          <Loader2 className="size-4 animate-spin" />
          Authentification 3-D Secure en cours…
        </div>
      )}
      <PaymentElement
        options={{
          fields: { billingDetails: { email: email ? "never" : "auto" } },
        }}
      />
      <Button type="submit" disabled={!stripe || submitting} className="h-11 cursor-pointer">
        {submitting ? (
          <>
            <Loader2 className="mr-2 size-4 animate-spin" /> Paiement en cours…
          </>
        ) : (
          <>
            <Lock className="mr-2 size-4" /> Payer 9,90 €
          </>
        )}
      </Button>
      <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="size-3.5 text-emerald-500" />
        Paiement sécurisé Stripe · aucune donnée bancaire stockée
      </p>
      <Button type="button" variant="ghost" onClick={onCancel} disabled={submitting} className="cursor-pointer">
        Annuler
      </Button>
    </form>
  );
}

function StripeCheckout({ email, onDone, onCancel }: { email: string; onDone: () => void; onCancel: () => void }) {
  // Hooks are always called first, in the same order — early returns come after.
  const { publishableKey, serverConfigured, isLoading: configLoading } = useStripeConfig();
  const user = useQuery(api.users.currentUser);
  const createIntent = useAction(api.stripe.createPaymentIntent);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const created = useRef(false);

  const stripePromise = useMemo(
    () => (publishableKey ? getStripePromise(publishableKey) : null),
    [publishableKey],
  );

  useEffect(() => {
    if (!publishableKey || created.current || !user) return;
    created.current = true;
    createIntent({ email: email || undefined, userId: user._id })
      .then((res) => {
        if (res.ok) {
          setClientSecret(res.clientSecret);
          setReference(res.reference);
        } else {
          setError(res.error);
        }
      })
      .catch(() => setError("Impossible de démarrer le paiement. Réessaie."));
  }, [publishableKey, createIntent, email, user]);

  const options = useMemo<StripeElementsOptions>(
    () => ({ clientSecret: clientSecret ?? "", appearance: { theme: "night" } }),
    [clientSecret],
  );

  if (configLoading) {
    return (
      <div className="flex items-center justify-center py-10">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!publishableKey || !serverConfigured) {
    return (
      <div className="flex flex-col gap-4 py-4 text-center">
        <p className="text-sm text-destructive">
          Le paiement par carte n'est pas encore activé : ajoute les clés Stripe (STRIPE_SECRET_KEY et
          STRIPE_PUBLISHABLE_KEY) dans les réglages de l'application. En attendant, utilise le mode démo ci-dessous.
        </p>
        <Button variant="outline" onClick={onCancel} className="cursor-pointer">Fermer</Button>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col gap-4 py-4 text-center">
        <p className="text-sm text-destructive">{error}</p>
        <Button variant="outline" onClick={onCancel} className="cursor-pointer">Fermer</Button>
      </div>
    );
  }

  if (!clientSecret) {
    return (
      <div className="flex items-center justify-center py-10">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <Elements stripe={stripePromise} options={options}>
      <CheckoutForm
        clientSecret={clientSecret}
        email={email}
        reference={reference!}
        onDone={onDone}
        onCancel={onCancel}
      />
    </Elements>
  );
}

// ---------------------------------------------------------------- premium card

function PremiumCard({ email, isPremium }: { email: string; isPremium: boolean }) {
  const confirmDemoPayment = useMutation(api.demoPayments.confirmDemoPayment);
  const [mode, setMode] = useState<"idle" | "stripe" | "demo">("idle");
  const [demoEmail, setDemoEmail] = useState(email);
  const [busy, setBusy] = useState(false);

  const onDone = () => {
    setMode("idle");
    toast.success("Premium activé ! 🎉 Bienvenue sur Beubeuland.");
  };

  const payDemo = async () => {
    setBusy(true);
    try {
      await confirmDemoPayment({ email: demoEmail.trim() || undefined });
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Échec du paiement démo.");
    } finally {
      setBusy(false);
    }
  };

  if (isPremium) {
    return (
      <Card className="relative overflow-hidden border-emerald-500/40 bg-emerald-500/5 shadow-none">
        <CardContent className="flex flex-col items-center gap-2 p-8 text-center">
          <BadgeCheck className="size-10 text-emerald-500" />
          <h3 className="text-lg font-semibold">Premium actif</h3>
          <p className="max-w-md text-sm text-muted-foreground">
            Toutes les vidéos et tous les forums de ville sont débloqués pendant 30 jours. Merci pour ton soutien ! 💜
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="relative overflow-hidden border-primary/40 bg-card/80 shadow-xl shadow-primary/10">
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary via-fuchsia-500 to-cyan-400" />
      <CardContent className="flex flex-col gap-4 p-8">
        {mode === "idle" && (
          <>
            <div className="text-center">
              <Badge className="mb-3 bg-primary/15 text-primary hover:bg-primary/15">
                <Sparkles className="mr-1 size-3" /> 30 jours d'accès
              </Badge>
              <div className="flex items-end justify-center gap-1">
                <span className="text-4xl font-extrabold tracking-tight">9,90 €</span>
                <span className="pb-1 text-sm text-muted-foreground">/ 30 jours</span>
              </div>
            </div>
            <ul className="mx-auto w-full max-w-sm space-y-2 text-sm">
              {[
                "Toutes les vidéos débloquées",
                "Forum privé par ville",
                "Reçu par email · sans engagement",
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <BadgeCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <Separator />
            <Button onClick={() => setMode("stripe")} className="h-11 w-full cursor-pointer gap-2 shadow-lg shadow-primary/25">
              <CreditCard className="size-4" /> Payer par carte (Stripe)
            </Button>
            <Button onClick={() => setMode("demo")} variant="outline" className="cursor-pointer">
              Mode démo (sans carte)
            </Button>
          </>
        )}

        {mode === "stripe" && (
          <StripeCheckout email={demoEmail} onDone={onDone} onCancel={() => setMode("idle")} />
        )}

        {mode === "demo" && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              Mode démo : active Premium immédiatement sans carte, pour tester le contenu et le forum.
            </p>
            <Input
              placeholder="email@example.com (optionnel)"
              type="email"
              value={demoEmail}
              onChange={(e) => setDemoEmail(e.target.value)}
            />
            <Button onClick={payDemo} disabled={busy} className="h-11 cursor-pointer gap-2">
              {busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Sparkles className="mr-2 size-4" />}
              Activer le Premium démo
            </Button>
            <Button onClick={() => setMode("idle")} variant="ghost" disabled={busy} className="cursor-pointer">
              Retour
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- video grid + player

function VideoGrid({ isPremium }: { isPremium: boolean }) {
  const videos = useQuery(api.videos.listPublished);
  const [playing, setPlaying] = useState<{ id: string; title: string } | null>(null);
  const playingVideo = videos?.find((v) => v._id === playing?.id) ?? null;

  // Single batched query returning signed media URLs for every video
  // (the server handles premium/free-tier gating itself).
  const mediaUrls = useQuery(api.videos.getMediaUrls);
  const playingVideoFileUrl = playing ? mediaUrls?.[playing.id]?.videoUrl : undefined;

  const open = (id: string, title: string) => {
    if (!isPremium) {
      toast.error("Abonne-toi au Premium pour regarder les vidéos.");
      return;
    }
    setPlaying({ id, title });
  };

  // The player always needs the real video file, not the thumbnail.

  if (videos === undefined) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (videos.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-14 text-center">
        <Play className="size-8 text-muted-foreground" />
        <p className="font-medium">Aucune vidéo publiée pour le moment</p>
        <p className="text-sm text-muted-foreground">Reviens bientôt — les premières vidéos arrivent.</p>
      </div>
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {videos.map((video) => {
        const thumb = mediaUrls?.[video._id]?.thumbUrl;
        return (
          <button
            key={video._id}
            type="button"
            onClick={() => open(video._id, video.title)}
            className="group relative overflow-hidden rounded-xl border border-border/70 bg-card text-left transition-colors hover:border-primary/40"
          >
            <div className="relative aspect-video w-full overflow-hidden">
              {thumb ? (
                <img
                  src={thumb}
                  alt={video.title}
                  className={cn("h-full w-full object-cover", !isPremium && "blurred-thumb")}
                />
              ) : (
                <div className="absolute inset-0 bg-gradient-to-br from-primary/25 via-fuchsia-500/15 to-cyan-400/10" />
              )}
              <div className={cn("absolute inset-0 flex items-center justify-center", !isPremium && "lock-overlay")}>
                {isPremium ? (
                  <div className="flex size-12 items-center justify-center rounded-full bg-black/50 backdrop-blur transition-transform group-hover:scale-110">
                    <Play className="size-5 fill-white text-white" />
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-1.5 text-white">
                    <Lock className="size-7" />
                    <span className="text-xs font-semibold tracking-wide">PREMIUM</span>
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-border/60 p-3">
              <span className="truncate text-sm font-medium">{video.title}</span>
              {video.city && <Badge variant="outline" className="shrink-0 text-xs">{video.city}</Badge>}
            </div>
          </button>
        );
      })}

      <Dialog open={!!playing} onOpenChange={(o) => !o && setPlaying(null)}>
        <DialogContent className="max-w-3xl overflow-hidden border-border/70 bg-card p-0">
          <DialogTitle className="sr-only">{playing?.title ?? "Lecteur vidéo"}</DialogTitle>
          {playingVideo && isPremium && playingVideoFileUrl ? (
            <video
              key={playingVideo._id}
              src={playingVideoFileUrl}
              controls
              autoPlay
              playsInline
              className="aspect-video max-h-[75vh] w-full bg-black"
            />
          ) : (
            <div className="flex h-64 items-center justify-center">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          )}
          <div className="flex items-center justify-between gap-2 border-t border-border/60 px-4 py-3">
            <span className="truncate text-sm font-medium">{playing?.title}</span>
            {playingVideo?.city && (
              <Badge variant="outline" className="shrink-0 text-xs">{playingVideo.city}</Badge>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------- forum

const CITIES = ["Paris", "Lyon", "Marseille", "Bordeaux", "Lille", "Toulouse"];

function Forum({ isPremium }: { isPremium: boolean }) {
  const [city, setCity] = useState(CITIES[0]);
  const [body, setBody] = useState("");
  const posts = useQuery(api.forum.listByCity, isPremium ? { city } : "skip");
  const post = useMutation(api.forum.post);

  const send = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!body.trim()) return;
    try {
      await post({ city, body });
      setBody("");
      toast.success("Message publié !");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erreur lors de l'envoi.");
    }
  };

  return (
    <div className="rounded-xl border border-border/70 bg-card/60">
      <div className="flex flex-wrap gap-1.5 border-b border-border/60 p-3">
        {CITIES.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCity(c)}
            className={cn(
              "cursor-pointer rounded-full px-3 py-1.5 text-sm transition-colors",
              c === city
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:text-foreground",
            )}
          >
            {c}
          </button>
        ))}
      </div>

      {!isPremium ? (
        <div className="flex flex-col items-center gap-2 p-10 text-center">
          <Lock className="size-6 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            Le forum par ville est réservé aux membres Premium.
          </p>
        </div>
      ) : (
        <>
          <div className="flex max-h-80 flex-col gap-3 overflow-y-auto p-4">
            {posts === undefined && (
              <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
            )}
            {posts?.length === 0 && (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Aucun message dans {city} pour l'instant. Lance la discussion !
              </p>
            )}
            {posts?.map((p) => (
              <div key={p._id} className="rounded-lg bg-muted/60 p-3">
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{p.authorName}</span>
                  <span>{new Date(p.createdAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm">{p.body}</p>
              </div>
            ))}
          </div>
          <form onSubmit={send} className="flex gap-2 border-t border-border/60 p-3">
            <Input
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={`Message dans #${city.toLowerCase()}…`}
              maxLength={500}
            />
            <Button type="submit" disabled={!body.trim()} className="cursor-pointer">Envoyer</Button>
          </form>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- admin

function AdminPanel() {
  const stats = useQuery(api.admin.stats);
  const payments = useQuery(api.admin.listPayments);
  const videos = useQuery(api.videos.listAll);
  const setStatus = useMutation(api.videos.setStatus);
  const remove = useMutation(api.videos.remove);
  const generateUploadUrl = useMutation(api.videos.generateUploadUrl);
  const registerVideo = useMutation(api.videos.upload);
  const verifyAdminCode = useMutation(api.admin.verifyAdminCode);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fmt = (cents: number) => `${(cents / 100).toFixed(2)} €`;

  const handleUpload = async () => {
    if (!file || !title.trim()) return;
    setUploading(true);
    try {
      const uploadUrl = await generateUploadUrl();
      const storageId = await uploadToStorage(uploadUrl, file);
      let thumbStorageId: Id<"_storage"> | undefined;
      const thumb = await captureThumb(file);
      if (thumb) {
        const thumbUrl = await generateUploadUrl();
        thumbStorageId = await uploadToStorage(thumbUrl, thumb);
      }
      await registerVideo({
        title: title.trim(),
        storageId,
        thumbStorageId,
        mimeType: file.type || undefined,
        size: file.size,
      });
      toast.success("Vidéo envoyée — en attente de modération.");
      setTitle("");
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Échec de l'upload.");
    } finally {
      setUploading(false);
    }
  };

  if (!stats) {
    return (
      <Card className="border-primary/40 bg-card/80">
        <CardContent className="flex flex-col gap-3 p-6">
          <h3 className="font-semibold">Mode admin</h3>
          <p className="text-sm text-muted-foreground">
            Entre le code développeur pour débloquer le tableau de bord (modération, paiements, stats).
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await verifyAdminCode({ code });
                toast.success("Mode admin activé");
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Code incorrect");
              }
            }}
            className="flex gap-2"
          >
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code développeur" />
            <Button type="submit" className="cursor-pointer">Débloquer</Button>
          </form>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="border-border/70 bg-card/60 shadow-none">
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="text-sm font-semibold">Uploader une vidéo</div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Titre de la vidéo"
              className="sm:flex-1"
            />
            <Input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="text-muted-foreground sm:w-72 file:mr-2 file:cursor-pointer file:rounded-md file:border-0 file:bg-primary file:px-2 file:py-1 file:text-xs file:text-primary-foreground"
            />
          </div>
          <Button
            onClick={handleUpload}
            disabled={uploading || !file || !title.trim()}
            className="cursor-pointer gap-2 self-start"
          >
            {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
            {uploading ? "Envoi en cours…" : "Envoyer (modération)"}
          </Button>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Vidéos", value: stats.videos },
          { label: "En attente", value: stats.pendingVideos },
          { label: "Paiements", value: stats.paymentsCount },
          { label: "Revenus", value: fmt(stats.revenueCents) },
        ].map((s) => (
          <Card key={s.label} className="border-border/70 bg-card/60 shadow-none">
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{s.label}</p>
              <p className="mt-1 text-xl font-bold">{s.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="border-border/70 bg-card/60 shadow-none">
        <CardContent className="p-0">
          <div className="border-b border-border/60 px-4 py-3 text-sm font-semibold">
            Paiements récents
          </div>
          <div className="divide-y divide-border/60">
            {payments === undefined && <Loader2 className="mx-auto my-6 size-5 animate-spin text-muted-foreground" />}
            {payments?.length === 0 && (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">Aucun paiement pour l'instant.</p>
            )}
            {payments?.map((p) => (
              <div key={p._id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  <Badge
                    variant="outline"
                    className={cn(
                      "shrink-0 text-xs",
                      p.status === "succeeded" ? "text-emerald-500" : "text-destructive",
                    )}
                  >
                    {p.status === "succeeded" ? "Payé" : p.status === "failed" ? "Échoué" : "Annulé"}
                  </Badge>
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-muted-foreground">{p.email ?? p.reference}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {new Date(p.createdAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}
                      {p.cardBrand && p.cardLast4 ? ` · ${p.cardBrand} •••• ${p.cardLast4}` : ""}
                    </span>
                  </div>
                </div>
                <span className="shrink-0 font-medium">{fmt(p.amountTotal)} {p.currency.toUpperCase()}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="border-border/70 bg-card/60 shadow-none">
        <CardContent className="p-0">
          <div className="border-b border-border/60 px-4 py-3 text-sm font-semibold">
            Modération des vidéos
          </div>
          <div className="divide-y divide-border/60">
            {videos === undefined && <Loader2 className="mx-auto my-6 size-5 animate-spin text-muted-foreground" />}
            {videos?.length === 0 && (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">Aucune vidéo.</p>
            )}
            {videos?.map((v) => (
              <div key={v._id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  <Badge
                    variant="outline"
                    className={cn(
                      "shrink-0 text-xs",
                      v.status === "published" ? "text-emerald-500" : v.status === "pending" ? "text-amber-500" : "text-muted-foreground",
                    )}
                  >
                    {v.status === "published" ? "Publiée" : v.status === "pending" ? "En attente" : "Retirée"}
                  </Badge>
                  <span className="truncate">{v.title}</span>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  {v.status !== "published" && (
                    <Button
                      size="sm" variant="outline"
                      disabled={busy === v._id}
                      onClick={async () => { setBusy(v._id); await setStatus({ id: v._id, status: "published" }); setBusy(null); }}
                      className="h-7 cursor-pointer px-2 text-xs"
                    >
                      Publier
                    </Button>
                  )}
                  <Button
                    size="sm" variant="outline" className="h-7 cursor-pointer px-2 text-xs text-destructive"
                    disabled={busy === v._id}
                    onClick={async () => { setBusy(v._id); await remove({ id: v._id }); setBusy(null); }}
                  >
                    Supprimer
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- page

type Tab = "content" | "forum" | "admin";

export default function Dashboard() {
  const { user } = useAuthUser();
  const { isPremium, isLoading: premiumLoading } = usePremium();
  const isAdmin = useIsAdmin();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>("content");

  const email = user?.email ?? "";

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="pointer-events-none fixed inset-0 beubeu-glow" aria-hidden />

      <header className="sticky top-0 z-20 border-b border-border/60 bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold tracking-tight">
              Beubeu<span className="text-primary">land</span>
            </span>
            {isPremium && (
              <Badge className="bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/15">Premium</Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setTab("admin")}
                className="cursor-pointer rounded-full px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                Admin
              </button>
            )}
            <span className="hidden text-sm text-muted-foreground sm:block">
              {user?.name ?? user?.email ?? "Membre"}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="cursor-pointer"
              onClick={async () => {
                try {
                  await signOut();
                  navigate("/");
                } catch {
                  toast.error("Déconnexion impossible.");
                }
              }}
            >
              Déconnexion
            </Button>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Salut{user?.name ? ` ${user.name}` : ""} 👋
          </h1>
          <p className="text-muted-foreground">
            {isPremium
              ? "Ton accès Premium est actif — tout est débloqué."
              : "Débloque toutes les vidéos et le forum de ta ville."}
          </p>
        </div>

        <div className="mt-6 flex gap-1.5">
          {(["content", "forum", ...(isAdmin ? (["admin"] as const) : [])] as Tab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={cn(
                "cursor-pointer rounded-full px-4 py-2 text-sm font-medium transition-colors",
                t === tab ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground",
              )}
            >
              {t === "content" ? "Vidéos" : t === "forum" ? "Forum" : "Admin"}
            </button>
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-8">
          {tab === "content" && (
            <>
              {!premiumLoading && !isPremium && (
                <PremiumCard email={email} isPremium={false} />
              )}
              <section>
                <h2 className="mb-4 text-lg font-semibold">Vidéos de la communauté</h2>
                <VideoGrid isPremium={isPremium} />
              </section>
            </>
          )}

          {tab === "forum" && <Forum isPremium={isPremium} />}

          {tab === "admin" && isAdmin && <AdminPanel />}
        </div>
      </main>
    </div>
  );
}

function useAuthUser() {
  const user = useQuery(api.users.currentUser);
  return { user };
}
