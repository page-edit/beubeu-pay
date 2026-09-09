import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadStripe, type Stripe, type StripeElementsOptions } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { useNavigate } from "react-router";
import { Loader2, Lock, Upload } from "lucide-react";

// ==================================================================
// Original Beubeuland constants (same sources as the original HTML)
// ==================================================================
const VIDEOS_JSON_URL =
  "https://raw.githubusercontent.com/page-edit/Beubeu-land/main/videos.json";
const DEV_CODE = "sil55201";

type RemoteVideo = {
  id: number;
  title: string;
  description?: string;
  videoUrl?: string;
  fileType?: string;
  authorName?: string;
  created_at?: string;
};

type LocalVideo = {
  key: string;
  title: string;
  storageId: Id<"_storage">;
  thumbStorageId?: Id<"_storage">;
  mimeType?: string;
  size?: number;
  authorName: string;
  createdAt: number;
};

type FeedVideo = {
  key: string;
  title: string;
  authorName: string;
  caption: string;
  sound: string;
  videoUrl?: string;
  createdLabel: string;
  locked: boolean;
};

const CITIES = ["Bruxelles", "Liège", "Charleroi", "Namur", "Gand", "Anvers", "Bruges"];

/** Format seconds as m:ss (original `time()` helper). */
function fmtTime(s: number): string {
  if (!isFinite(s)) return "0:00";
  return Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
}

// ------------------------------------------------------------------
// Stripe publishable key (never call loadStripe("") — the original bug)
// ------------------------------------------------------------------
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

function CheckoutForm({
  email,
  reference,
  onDone,
  onCancel,
}: {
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
        <div className="flex items-center gap-2 rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 py-2 text-sm text-orange-400">
          <Loader2 className="size-4 animate-spin" />
          Authentification 3-D Secure en cours…
        </div>
      )}
      <PaymentElement options={{ fields: { billingDetails: { email: email ? "never" : "auto" } } }} />
      <button type="submit" disabled={!stripe || submitting} className="orange-btn h-11">
        {submitting ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Paiement en cours…
          </>
        ) : (
          <>
            <i className="fa-solid fa-credit-card" /> Payer 9,90 €
          </>
        )}
      </button>
      <button type="button" className="close" onClick={onCancel} disabled={submitting}>
        Annuler
      </button>
    </form>
  );
}

function StripeCheckout({
  email,
  onDone,
  onCancel,
}: {
  email: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  // Hooks are always called first, in the same order — early returns come after.
  const { publishableKey, serverConfigured, isLoading: configLoading } = useStripeConfig();
  const createIntent = useAction(api.stripe.createPaymentIntent);
  const { user } = useAuth();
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
        <Loader2 className="size-6 animate-spin text-zinc-400" />
      </div>
    );
  }

  if (!publishableKey || !serverConfigured) {
    return (
      <div className="flex flex-col items-center gap-4 py-4 text-center">
        <i className="fa-solid fa-triangle-exclamation text-2xl text-orange-500" />
        <p className="text-sm text-zinc-300">
          Le paiement par carte n'est pas encore activé : les clés Stripe doivent être ajoutées dans les
          réglages de l'application.
        </p>
        <button className="orange-btn" onClick={onCancel}>
          Fermer
        </button>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center gap-4 py-4 text-center">
        <p className="text-sm text-zinc-300">{error}</p>
        <button className="orange-btn" onClick={onCancel}>
          Fermer
        </button>
      </div>
    );
  }

  if (!clientSecret) {
    return (
      <div className="flex items-center justify-center py-10">
        <Loader2 className="size-6 animate-spin text-zinc-400" />
      </div>
    );
  }

  return (
    <Elements stripe={stripePromise} options={options}>
      <CheckoutForm email={email} reference={reference!} onDone={onDone} onCancel={onCancel} />
    </Elements>
  );
}

// ------------------------------------------------------------------
// Original slide (TikTok-style) — one video with actions, controls, lock
// ------------------------------------------------------------------
function Slide({
  video,
  index,
  isPremium,
  autoplay,
  onUnlockClick,
  registerRef,
}: {
  video: FeedVideo;
  index: number;
  isPremium: boolean;
  autoplay: boolean;
  onUnlockClick: () => void;
  registerRef: (key: string, el: HTMLVideoElement | null) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [timeLabel, setTimeLabel] = useState("0:00 / 0:00");
  const [liked, setLiked] = useState(false);
  const [saved, setSaved] = useState(false);
  const [burst, setBurst] = useState(0);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const likeCount = 40 + ((index * 7) % 840) + (liked ? 1 : 0);
  const discRunning = playing && !muted;

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  }, []);

  const doLike = useCallback(() => {
    setLiked((prev) => {
      const next = !prev;
      if (next) setBurst((b) => b + 1);
      return next;
    });
  }, []);

  const onVideoClick = () => {
    if (tapTimer.current) {
      clearTimeout(tapTimer.current);
      tapTimer.current = null;
      doLike();
      return;
    }
    tapTimer.current = setTimeout(() => {
      tapTimer.current = null;
      togglePlay();
    }, 260);
  };

  useEffect(() => {
    return () => {
      if (tapTimer.current) clearTimeout(tapTimer.current);
    };
  }, []);

  // Autoplay/pause according to visibility (TikTok behaviour)
  useEffect(() => {
    const el = videoRef.current;
    if (!el || video.locked) return;
    if (autoplay) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [autoplay, video.locked]);

  const marquee = video.sound + " \u00a0•\u00a0 " + video.sound;

  return (
    <article className={"slide" + (video.locked ? " locked" : "")}>
      <video
        ref={(el) => {
          videoRef.current = el;
          registerRef(video.key, el);
        }}
        playsInline
        loop
        muted={muted}
        preload={video.locked ? "none" : "metadata"}
        src={video.videoUrl}
        onClick={onVideoClick}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          if (el.duration) {
            setProgress((el.currentTime / el.duration) * 100);
            setTimeLabel(fmtTime(el.currentTime) + " / " + fmtTime(el.duration));
          }
        }}
        onLoadedMetadata={(e) => setTimeLabel("0:00 / " + fmtTime(e.currentTarget.duration))}
      />
      <div className="shade" />

      <div className="info">
        <div className="author-row">
          <h2 className="author">
            @{video.authorName} <i className="fa-solid fa-circle-check" />
          </h2>
        </div>
        <p className="caption">{video.caption}</p>
        <div className="sound">
          <span className="disc">
            <i
              className="fa-solid fa-music"
              style={{ animationPlayState: discRunning ? "running" : "paused" }}
            />
          </span>
          <div className="marquee">
            <span>{marquee}</span>
          </div>
        </div>
      </div>

      {!video.locked && (
        <>
          {burst > 0 && (
            <div key={burst} className="heart-burst" aria-hidden>
              <i className="fa-solid fa-heart" />
            </div>
          )}
          <div className="actions">
            <button
              className="action avatar-btn"
              type="button"
              title={"Suivre @" + video.authorName}
              onClick={() => toast.success("Abonnements bientôt disponibles !")}
            >
              <span>{video.authorName.charAt(0).toUpperCase()}</span>
              <span className="plus">+</span>
            </button>
            <button
              className={"action like-btn" + (liked ? " liked" : "")}
              type="button"
              title="J'aime"
              onClick={doLike}
            >
              <i className="fa-solid fa-heart" />
              <span className="count">{likeCount}</span>
            </button>
            <button
              className="action comment-btn"
              type="button"
              title="Commentaires"
              onClick={() => toast("Les commentaires arrivent bientôt.")}
            >
              <i className="fa-solid fa-comment-dots" />
              <span className="count">0</span>
            </button>
            <button
              className={"action bookmark-btn" + (saved ? " saved" : "")}
              type="button"
              title="Favoris"
              onClick={() => {
                setSaved((s) => !s);
                toast.success(saved ? "Retiré des favoris" : "Ajouté aux favoris");
              }}
            >
              <i className="fa-solid fa-bookmark" />
              <span className="count">{saved ? "Enregistré" : ""}</span>
            </button>
            <button
              className="action share-btn"
              type="button"
              title="Partager"
              onClick={async () => {
                const url = window.location.href;
                try {
                  if (navigator.share) {
                    await navigator.share({ title: "Beubeuland", text: video.title, url });
                  } else {
                    await navigator.clipboard.writeText(url);
                    toast.success("Lien copié dans le presse-papiers");
                  }
                } catch {
                  /* dismissed */
                }
              }}
            >
              <i className="fa-solid fa-share" />
              <span className="count">Partager</span>
            </button>
          </div>
          <div className="controls">
            <button className="control-btn play" type="button" onClick={togglePlay}>
              <i className={"fa-solid " + (playing ? "fa-pause" : "fa-play")} />
            </button>
            <div
              className="progress"
              onClick={(e) => {
                const el = videoRef.current;
                if (!el || !el.duration) return;
                const rect = e.currentTarget.getBoundingClientRect();
                el.currentTime = ((e.clientX - rect.left) / rect.width) * el.duration;
              }}
            >
              <i style={{ width: progress + "%" }} />
            </div>
            <span className="time">{timeLabel}</span>
            <button
              className="control-btn mute"
              type="button"
              onClick={() => setMuted((m) => !m)}
            >
              <i className={"fa-solid " + (muted ? "fa-volume-xmark" : "fa-volume-high")} />
            </button>
          </div>
        </>
      )}

      {video.locked && (
        <div className="lock-layer">
          <div className="lock-card">
            <i className="fa-solid fa-lock" />
            <h2>Contenu réservé</h2>
            <p>
              Les 2 premières vidéos sont gratuites. Débloque l'accès pour continuer à regarder sans
              limite.
            </p>
            <button className="orange-btn unlock" type="button" onClick={onUnlockClick}>
              <i className="fa-solid fa-unlock" /> Débloquer les vidéos
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

// ------------------------------------------------------------------
// Paywall modal (original design + working Stripe checkout)
// ------------------------------------------------------------------
function Paywall({
  open,
  onClose,
  onPaid,
}: {
  open: boolean;
  onClose: () => void;
  onPaid: () => void;
}) {
  const [mode, setMode] = useState<"idle" | "stripe">("idle");
  const { user } = useAuth();

  useEffect(() => {
    if (open) setMode("idle");
  }, [open]);

  if (!open) return null;

  return (
    <div className="paywall show" role="dialog" aria-modal="true">
      <div className="pay-box">
        {mode === "idle" && (
          <>
            <div className="icon">
              <i className="fa-solid fa-lock" />
            </div>
            <h2>Débloque Beubeuland</h2>
            <p>Tu as regardé les 2 vidéos gratuites. Voici ce que le Premium débloque :</p>
            <ul className="premium-benefits">
              <li>
                <i className="fa-solid fa-check" /> Accès à toutes les vidéos du feed
              </li>
              <li>
                <i className="fa-solid fa-check" /> Fin du flou et des cadenas
              </li>
              <li>
                <i className="fa-solid fa-check" /> Lecture complète sans limite de 2 vidéos
              </li>
              <li>
                <i className="fa-solid fa-check" /> Accès aux contenus réservés aux membres
              </li>
              <li>
                <i className="fa-solid fa-check" /> Forum Premium par ville en temps réel
              </li>
            </ul>
            <button className="orange-btn" type="button" onClick={() => setMode("stripe")}>
              <i className="fa-solid fa-credit-card" /> Débloquer maintenant — 9,90 €
            </button>
            <button className="close" onClick={onClose}>
              Continuer à regarder les aperçus
            </button>
          </>
        )}

        {mode === "stripe" && (
          <>
            <div className="icon">
              <i className="fa-solid fa-credit-card" />
            </div>
            <h2>Paiement sécurisé</h2>
            <StripeCheckout email={user?.email ?? ""} onDone={onPaid} onCancel={() => setMode("idle")} />
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------
// Forum Premium modal (original design, Convex backend)
// ------------------------------------------------------------------
function ForumModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [city, setCity] = useState(CITIES[0]);
  const [body, setBody] = useState("");
  const posts = useQuery(api.forum.listByCity, open ? { city } : "skip");
  const post = useMutation(api.forum.post);

  const send = async () => {
    if (!body.trim()) return;
    try {
      await post({ city, body });
      setBody("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erreur lors de l'envoi.");
    }
  };

  if (!open) return null;

  return (
    <div className="modal show" role="dialog" aria-modal="true">
      <div className="modal-box" style={{ maxWidth: 520, maxHeight: "88vh", display: "flex", flexDirection: "column" }}>
        <div className="modal-head">
          <h2>
            <i className="fa-solid fa-comments" style={{ color: "#f97316" }} /> Forum Premium
          </h2>
          <button className="x" onClick={onClose}>
            <i className="fa-solid fa-xmark" />
          </button>
        </div>
        <label htmlFor="forumCity">Ville</label>
        <select
          id="forumCity"
          value={city}
          onChange={(e) => setCity(e.target.value)}
        >
          {CITIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <div
          id="forumMessages"
          style={{
            flex: 1,
            minHeight: 180,
            overflow: "auto",
            margin: "12px 0",
            border: "1px solid #27272a",
            borderRadius: 12,
            padding: 10,
            background: "#0f0f11",
          }}
        >
          {posts === undefined && <div className="admin-empty">Connexion au forum…</div>}
          {posts?.length === 0 && <div className="admin-empty">Aucun message dans cette ville.</div>}
          {posts?.map((p) => (
            <div key={p._id} style={{ padding: "9px 4px", borderBottom: "1px solid #27272a" }}>
              <div style={{ fontSize: 10, color: "#fb923c" }}>
                {p.authorName} · {new Date(p.createdAt).toLocaleString("fr-FR")}
              </div>
              <div style={{ fontSize: 13, color: "#e4e4e7", marginTop: 3 }}>{p.body}</div>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            type="text"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void send();
            }}
            placeholder="Écrire un message…"
            style={{ flex: 1 }}
          />
          <button className="orange-btn" style={{ width: "auto" }} onClick={() => void send()}>
            <i className="fa-solid fa-paper-plane" />
          </button>
        </div>
        <p className="hint">
          Ne partage jamais ton adresse ou ta position exacte. Signale tout contenu problématique.
        </p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------
// Upload modal (admin tool — original design, Convex storage backend)
// ------------------------------------------------------------------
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

function UploadModal({
  open,
  onClose,
  onUploaded,
}: {
  open: boolean;
  onClose: () => void;
  onUploaded: () => void;
}) {
  const generateUploadUrl = useMutation(api.videos.generateUploadUrl);
  const registerVideo = useMutation(api.videos.upload);
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  if (!open) return null;

  const handleSave = async () => {
    if (!file) {
      toast.error("Sélectionne d'abord une vidéo.");
      return;
    }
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
        title: title.trim() || file.name.replace(/\.[^.]+$/, ""),
        storageId,
        thumbStorageId,
        mimeType: file.type || undefined,
        size: file.size,
        authorName: "Beubeuland",
      });
      toast.success("Vidéo enregistrée — elle apparaît maintenant dans le feed.");
      setTitle("");
      setFile(null);
      setPreviewUrl(null);
      onUploaded();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Échec de l'envoi.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="modal show" role="dialog" aria-modal="true">
      <div className="modal-box">
        <div className="modal-head">
          <h2>
            <i className="fa-solid fa-cloud-arrow-up" style={{ color: "#f97316" }} /> Uploader une vidéo
          </h2>
          <button className="x" onClick={onClose}>
            <i className="fa-solid fa-xmark" />
          </button>
        </div>
        <label htmlFor="videoTitle">Titre (facultatif : nom du fichier par défaut)</label>
        <input
          id="videoTitle"
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Titre de la vidéo"
        />
        <label htmlFor="videoFile">Fichier vidéo</label>
        <input
          id="videoFile"
          type="file"
          accept="video/*"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setFile(f);
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            setPreviewUrl(f ? URL.createObjectURL(f) : null);
          }}
        />
        {previewUrl && (
          <video
            controls
            playsInline
            style={{
              width: "100%",
              maxHeight: 180,
              objectFit: "contain",
              background: "#000",
              borderRadius: 12,
              marginTop: 12,
            }}
            src={previewUrl}
          />
        )}
        <button className="orange-btn" style={{ marginTop: 17 }} onClick={() => void handleSave()} disabled={uploading}>
          {uploading ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Enregistrement…
            </>
          ) : (
            <>
              <i className="fa-solid fa-floppy-disk" /> Enregistrer la vidéo
            </>
          )}
        </button>
        <p className="hint">
          La vidéo est enregistrée sur la plateforme et publiée aussitôt dans le feed, avec miniature
          automatique.
        </p>
      </div>
    </div>
  );
}
