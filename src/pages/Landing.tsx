import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { Loader2 } from "lucide-react";

// ==================================================================
// Original Beubeuland constants
// ==================================================================
const FREE_LIMIT = 2;
const DEV_CODE = "sil55201";
const MODELS_URL = "/exclus.html";
/** Compte Snapchat « snap nudes » promu dans la section Modèles. */
const SNAP_URL = "https://snapchat.com/t/yN6WxRhs";
const TELEGRAM_URL = "https://t.me/access135";
/** Lien de paiement Stripe (Payment Link) — redirige vers la plateforme après paiement. */
const PAYMENT_LINK_URL = "https://buy.stripe.com/14AaEW11K83w9cnc2Wew814";
/** Pop-ups d'urgence : 4 affichages, toutes les 10 s, seulement si non-premium. */
const POPUP_MAX_SHOWS = 4;
const POPUP_INTERVAL_MS = 10_000;
const CITIES = ["Bruxelles", "Liège", "Charleroi", "Namur", "Gand", "Anvers", "Bruges"];

type FeedVideo = {
  key: string;
  title: string;
  authorName: string;
  caption: string;
  sound: string;
  videoUrl?: string;
  createdLabel: string;
};

/** Format seconds as m:ss (original `time()` helper). */
function fmtTime(s: number): string {
  if (!isFinite(s)) return "0:00";
  return Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
}

// ------------------------------------------------------------------
// LocalStorage helpers (likes / favoris / abonnements / commentaires)
// — same keys and behaviour as the original HTML app.
// ------------------------------------------------------------------
function readMap(key: string): Record<string, true> {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}");
  } catch {
    return {};
  }
}
function writeMap(key: string, map: Record<string, true>) {
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}
function toggleInMap(key: string, id: string): boolean {
  const map = readMap(key);
  if (map[id]) delete map[id];
  else map[id] = true;
  writeMap(key, map);
  return !!map[id];
}

const LIKES_KEY = "beubeuland_likes";
const SAVED_KEY = "beubeuland_saved";
const FOLLOWING_KEY = "beubeuland_following";
const commentsKey = (id: string) => `beubeuland_comments_${id}`;

type Comment = { text: string; author: string; date: string };

/** Checkout sessions déjà vérifiées lors de cette session de navigation. */
const verifiedSessions = new Set<string>();

function getComments(id: string): Comment[] {
  try {
    return JSON.parse(localStorage.getItem(commentsKey(id)) || "[]");
  } catch {
    return [];
  }
}
function addComment(id: string, text: string) {
  const list = getComments(id);
  list.push({
    text,
    author: "Moi",
    date: new Date().toLocaleString("fr-FR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }),
  });
  try {
    localStorage.setItem(commentsKey(id), JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------------
// Paiement : lien Stripe Checkout (page hébergée par Stripe, carte + 3-D
// Secure). Aucune donnée bancaire ne transite par la plateforme.
// ------------------------------------------------------------------

// ------------------------------------------------------------------
// Original slide (TikTok-style) — video, actions, controls, lock
// ------------------------------------------------------------------
function Slide({
  video,
  index,
  locked,
  feedEl,
  onUnlockClick,
}: {
  video: FeedVideo;
  index: number;
  locked: boolean;
  feedEl: HTMLDivElement | null;
  onUnlockClick: () => void;
}) {
  const articleRef = useRef<HTMLElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [timeLabel, setTimeLabel] = useState("0:00 / 0:00");
  const [liked, setLiked] = useState(() => !!readMap(LIKES_KEY)[video.key]);
  const [saved, setSaved] = useState(() => !!readMap(SAVED_KEY)[video.key]);
  const [following, setFollowing] = useState(() => !!readMap(FOLLOWING_KEY)[video.authorName]);
  const [burst, setBurst] = useState(0);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<Comment[]>(() => getComments(video.key));
  const [commentInput, setCommentInput] = useState("");
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const renameVideo = useMutation(api.videos.renameVideo);
  const [editingTitle, setTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  const likeCount = 40 + ((index * 7) % 840) + (liked ? 1 : 0);
  const discRunning = playing && !muted;
  const marquee = video.sound + " \u00a0•\u00a0 " + video.sound;

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  }, []);

  const doLike = useCallback(() => {
    const next = toggleInMap(LIKES_KEY, video.key);
    setLiked(next);
    if (next) setBurst((b) => b + 1);
  }, [video.key]);

  const onVideoClick = () => {
    if (tapTimer.current) {
      clearTimeout(tapTimer.current);
      tapTimer.current = null;
      doLike(); // double-tap = j'aime (comme TikTok)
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

  // Autoplay when the slide is visible in the feed (TikTok behaviour)
  useEffect(() => {
    const el = articleRef.current;
    if (!el || !feedEl) return;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => setVisible(entry.intersectionRatio >= 0.65));
      },
      { root: feedEl, threshold: [0.65] },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [feedEl]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || locked) return;
    if (visible) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [visible, locked]);

  const openComments = () => {
    setComments(getComments(video.key));
    setCommentsOpen(true);
  };
  const sendComment = () => {
    const text = commentInput.trim();
    if (!text) return;
    addComment(video.key, text);
    setComments(getComments(video.key));
    setCommentInput("");
  };

  const saveTitle = async () => {
    const clean = titleDraft.trim();
    if (!clean) {
      toast.error("Le titre ne peut pas être vide.");
      return;
    }
    try {
      await renameVideo({ id: video.key as Id<"videos">, title: clean });
      setTitleEditing(false);
      toast.success("Titre modifié");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Modification impossible");
    }
  };

  return (
    <article ref={articleRef} className={"slide" + (locked ? " locked" : "")}>
      <video
        ref={videoRef}
        playsInline
        loop
        muted={muted}
        preload={locked ? "none" : "metadata"}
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
        onError={() => setTimeLabel("Vidéo indisponible")}
      />
      <div className="shade" />

      <div className="info">
        <div className="author-row">
          <h2 className="author">
            @{video.authorName} <i className="fa-solid fa-circle-check" />
          </h2>
        </div>
        {editingTitle ? (
          <div className="caption-edit">
            <input
              autoFocus
              type="text"
              maxLength={120}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void saveTitle();
                if (e.key === "Escape") setTitleEditing(false);
              }}
              placeholder="Titre de la vidéo"
            />
            <button
              type="button"
              className="caption-edit-btn ok"
              title="Enregistrer"
              onClick={() => void saveTitle()}
            >
              <i className="fa-solid fa-check" />
            </button>
            <button
              type="button"
              className="caption-edit-btn"
              title="Annuler"
              onClick={() => setTitleEditing(false)}
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
        ) : (
          <p className="caption">
            {video.caption}
            <button
              className="caption-edit-trigger"
              type="button"
              title="Modifier le titre"
              onClick={() => {
                setTitleDraft(video.title);
                setTitleEditing(true);
              }}
            >
              <i className="fa-solid fa-pen" />
            </button>
          </p>
        )}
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

      {!locked && (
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
              onClick={() => {
                const next = toggleInMap(FOLLOWING_KEY, video.authorName);
                setFollowing(next);
                toast.success(next ? "Tu suis @" + video.authorName : "Tu ne suis plus @" + video.authorName);
              }}
            >
              <span>{video.authorName.charAt(0).toUpperCase()}</span>
              <span className="plus">{following ? <i className="fa-solid fa-check" /> : "+"}</span>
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
            <button className="action comment-btn" type="button" title="Commentaires" onClick={openComments}>
              <i className="fa-solid fa-comment-dots" />
              <span className="count">{comments.length}</span>
            </button>
            <button
              className={"action bookmark-btn" + (saved ? " saved" : "")}
              type="button"
              title="Favoris"
              onClick={() => {
                const next = toggleInMap(SAVED_KEY, video.key);
                setSaved(next);
                toast.success(next ? "Ajouté aux favoris" : "Retiré des favoris");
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

      {locked && (
        <div className="lock-layer">
          <div className="lock-card">
            <i className="fa-solid fa-lock" />
            <h2>Contenu réservé</h2>
            <p>
              Les 2 premières vidéos sont gratuites. Accède à toutes les autres pour seulement 3 €
              pour 2 mois.
            </p>
            <button className="orange-btn unlock" type="button" onClick={onUnlockClick}>
              <i className="fa-solid fa-unlock" /> Débloquer les vidéos
            </button>
          </div>
        </div>
      )}

      {/* Panneau de commentaires (bottom sheet type TikTok) */}
      {commentsOpen && (
        <div
          className="comments-sheet show"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCommentsOpen(false);
          }}
        >
          <div className="comments-head">
            <h2>
              <span>{comments.length}</span> commentaires
            </h2>
            <button className="x" onClick={() => setCommentsOpen(false)}>
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
          <div className="comments-list">
            {comments.length === 0 && (
              <div className="admin-empty">Aucun commentaire. Sois le premier !</div>
            )}
            {comments.map((c, i) => (
              <div key={i} className="comment">
                <div className="c-head">
                  <span>@{c.author}</span>
                  <time>{c.date}</time>
                </div>
                <div className="c-text">{c.text}</div>
              </div>
            ))}
          </div>
          <div className="comments-input">
            <input
              type="text"
              placeholder="Ajouter un commentaire…"
              autoComplete="off"
              value={commentInput}
              onChange={(e) => setCommentInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") sendComment();
              }}
            />
            <button type="button" aria-label="Envoyer" onClick={sendComment}>
              <i className="fa-solid fa-paper-plane" />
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
function Paywall({ open, onClose }: { open: boolean; onClose: () => void }) {
  const startCheckout = useAction(api.checkout.startCheckout);
  const [paying, setPaying] = useState(false);

  // Nouveau flux : commande unique créée SERVEUR puis session Stripe Checkout.
  // En cas d'indisponibilité, repli sur le lien de paiement existant.
  const buy = async () => {
    if (paying) return;
    setPaying(true);
    try {
      const res = await startCheckout({
        productKey: "premium_2m",
        origin: window.location.origin,
      });
      if (res.ok && res.url) {
        const url = res.url;
        try {
          if (window.top && window.top !== window) window.top.location.assign(url);
          else window.location.assign(url);
        } catch {
          window.location.assign(url);
        }
        return;
      }
      toast.error(res.error ?? "Paiement indisponible — ouverture du lien sécurisé.");
      window.open(PAYMENT_LINK_URL, "_top");
    } catch {
      window.open(PAYMENT_LINK_URL, "_top");
    } finally {
      setPaying(false);
    }
  };

  if (!open) return null;

  return (
    <div className="paywall show" role="dialog" aria-modal="true">
      <div className="pay-box">
        <div className="icon">
          <i className="fa-solid fa-lock" />
        </div>
        <h2>Débloque Beubeuland</h2>
        <p>Tu as regardé les 2 vidéos gratuites. Pour accéder aux autres vidéos :</p>
        <ul className="premium-benefits">
          <li>
            💶 <b>3 € pour 2 mois</b> seulement — accès complet
          </li>
          <li>
            🔥 Accès au <b>forum des plans cul dans toute la Belgique</b>
          </li>
          <li>
            ✈️ Accès au <b>Telegram privé Beubeuland</b>
          </li>
          <li>
            💎 Accès au <b>contenu exclusif des modèles Beubeuland</b>
          </li>
          <li>
            🎬 Toutes les vidéos sans flou ni cadenas
          </li>
        </ul>
        {/* Paiement via le système de commandes interne (vérification serveur +
            webhook), avec repli automatique sur le lien Stripe existant. */}
        <button className="orange-btn" type="button" onClick={() => void buy()} disabled={paying}>
          <i className="fa-solid fa-credit-card" />{" "}
          {paying ? "Ouverture du paiement…" : "S'abonner maintenant"}
        </button>
        <button className="close" onClick={onClose}>
          Continuer à regarder les aperçus
        </button>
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
      <div
        className="modal-box"
        style={{ maxWidth: 520, maxHeight: "88vh", display: "flex", flexDirection: "column" }}
      >
        <div className="modal-head">
          <h2>
            <i className="fa-solid fa-comments" style={{ color: "#f97316" }} /> Forum Premium
          </h2>
          <button className="x" onClick={onClose}>
            <i className="fa-solid fa-xmark" />
          </button>
        </div>
        <label htmlFor="forumCity">Ville</label>
        <select id="forumCity" value={city} onChange={(e) => setCity(e.target.value)}>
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
    let settled = false;
    const cleanup = (blob: Blob | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      URL.revokeObjectURL(url);
      resolve(blob);
    };
    // Garde-fou : si le navigateur ne sait pas décoder la vidéo (MOV/HEVC, etc.),
    // on n'attend jamais indéfiniment — la vidéo est publiée sans miniature.
    const guard = setTimeout(() => cleanup(null), 8000);
    video.preload = "metadata";
    video.muted = true;
    video.src = url;
    video.onloadeddata = () => {
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
      try {
        video.currentTime = Math.min(1, duration / 3);
      } catch {
        drawThumb();
      }
    };
    video.onseeked = () => drawThumb();
    function drawThumb() {
      try {
        const canvas = document.createElement("canvas");
        const ratio = video.videoHeight && video.videoWidth ? video.videoHeight / video.videoWidth : 9 / 16;
        canvas.width = 640;
        canvas.height = Math.round(640 * ratio);
        const ctx = canvas.getContext("2d");
        if (!ctx) return cleanup(null);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => cleanup(blob), "image/jpeg", 0.8);
      } catch {
        cleanup(null);
      }
    }
    video.onerror = () => cleanup(null);
  });
}

/**
 * Envoi du fichier vers le stockage Convex avec progression réelle et timeout.
 * (Avant : un fetch sans retour — un gros fichier laissait « Enregistrement… »
 * tourner à l'infini sans aucune indication.)
 */
function uploadToStorage(
  uploadUrl: string,
  blob: Blob,
  onProgress?: (pct: number) => void,
): Promise<Id<"_storage">> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", uploadUrl);
    xhr.timeout = 5 * 60 * 1000; // garde-fou client (le serveur coupe à 2 min)
    xhr.setRequestHeader("Content-Type", blob.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const json = JSON.parse(xhr.responseText) as { storageId: Id<"_storage"> };
          resolve(json.storageId);
        } catch {
          reject(new Error("Réponse inattendue du serveur après l'envoi."));
        }
      } else if (xhr.status === 413) {
        reject(new Error("Fichier trop lourd — essaie une vidéo plus courte."));
      } else {
        reject(new Error(`Échec de l'envoi du fichier (code ${xhr.status}).`));
      }
    };
    xhr.onerror = () => reject(new Error("Connexion interrompue pendant l'envoi. Réessaie."));
    xhr.ontimeout = () => reject(new Error("Envoi trop long — réduis la taille de la vidéo puis réessaie."));
    xhr.onabort = () => reject(new Error("Envoi annulé."));
    xhr.send(blob);
  });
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
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<{ file: File; url: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [step, setStep] = useState("");
  const [progress, setProgress] = useState<number | null>(null);

  if (!open) return null;

  const handleFiles = (selected: FileList | null) => {
    const picked = selected ? Array.from(selected) : [];
    const tooBig = picked.filter((f) => f.size > 500 * 1024 * 1024);
    const ok = picked.filter((f) => f.size <= 500 * 1024 * 1024);
    if (tooBig.length > 0) {
      toast.error(
        `${tooBig.length} vidéo(s) trop lourde(s) (500 Mo max) : ${tooBig
          .map((f) => f.name)
          .join(", ")} — compresse-les puis réessaie.`,
      );
    }
    if (ok.length === 0) return;
    setFiles(ok);
    setPreviews((prev) => {
      prev.forEach((p) => URL.revokeObjectURL(p.url));
      return ok.map((file) => ({ file, url: URL.createObjectURL(file) }));
    });
  };

  const handleSave = async () => {
    if (files.length === 0) {
      toast.error("Sélectionne d'abord au moins une vidéo.");
      return;
    }
    setUploading(true);
    setProgress(0);
    try {
      const sharedTitle = title.trim();
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const label =
          files.length > 1 ? `(${i + 1}/${files.length}) ${file.name}` : file.name;
        setStep(`Préparation de l'envoi — ${label}…`);
        const uploadUrl = await generateUploadUrl();
        setStep(
          `Envoi de ${label} (${(file.size / 1024 / 1024).toFixed(1)} Mo)…`,
        );
        const storageId = await uploadToStorage(uploadUrl, file, (pct) =>
          setProgress(pct),
        );
        let thumbStorageId: Id<"_storage"> | undefined;
        setStep(`Génération de la miniature — ${label}…`);
        setProgress(null);
        const thumb = await captureThumb(file);
        if (thumb) {
          const thumbUrl = await generateUploadUrl();
          thumbStorageId = await uploadToStorage(thumbUrl, thumb);
        }
        setStep(`Publication dans le feed — ${label}…`);
        await registerVideo({
          title:
            sharedTitle ||
            (files.length > 1
              ? file.name.replace(/\.[^.]+$/, "")
              : sharedTitle || file.name.replace(/\.[^.]+$/, "")),
          storageId,
          thumbStorageId,
          mimeType: file.type || undefined,
          size: file.size,
          authorName: "Beubeuland",
        });
      }
      toast.success(
        files.length > 1
          ? `${files.length} vidéos enregistrées — elles apparaissent maintenant dans le feed.`
          : "Vidéo enregistrée — elle apparaît maintenant dans le feed.",
      );
      setTitle("");
      setFiles([]);
      setPreviews((prev) => {
        prev.forEach((p) => URL.revokeObjectURL(p.url));
        return [];
      });
      onUploaded();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Échec de l'envoi.");
    } finally {
      setUploading(false);
      setStep("");
      setProgress(null);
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
        <label htmlFor="videoTitle">
          Titre (facultatif : appliqué à toutes, sinon nom du fichier)
        </label>
        <input
          id="videoTitle"
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Titre commun aux vidéos"
        />
        <label htmlFor="videoFile">Fichiers vidéo (plusieurs possibles)</label>
        <input
          id="videoFile"
          type="file"
          accept="video/*"
          multiple
          onChange={(e) => handleFiles(e.target.files)}
        />
        {previews.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
            {previews.map((p, i) => (
              <div
                key={p.url + i}
                style={{
                  position: "relative",
                  width: 96,
                  height: 150,
                  borderRadius: 10,
                  overflow: "hidden",
                  background: "#000",
                  border: "1px solid #3f3f46",
                }}
              >
                <video
                  muted
                  playsInline
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                  src={p.url}
                />
                <span
                  style={{
                    position: "absolute",
                    bottom: 4,
                    left: 0,
                    right: 0,
                    fontSize: 9,
                    color: "#fff",
                    background: "rgba(0,0,0,.55)",
                    padding: "1px 4px",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {p.file.name}
                </span>
              </div>
            ))}
          </div>
        )}
        {uploading && (
          <div style={{ marginTop: 14 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: 10,
                fontSize: 12,
                color: "#a1a1aa",
                marginBottom: 6,
              }}
            >
              <span>{step || "Enregistrement…"}</span>
              {progress !== null && <span style={{ color: "#f97316" }}>{progress}%</span>}
            </div>
            <div style={{ height: 6, borderRadius: 999, background: "#27272a", overflow: "hidden" }}>
              <div
                style={{
                  height: "100%",
                  width: `${progress ?? 100}%`,
                  borderRadius: 999,
                  background: "linear-gradient(90deg,#f97316,#fb923c)",
                  transition: "width 200ms ease",
                }}
              />
            </div>
          </div>
        )}
        <button
          className="orange-btn"
          style={{ marginTop: 17 }}
          onClick={() => void handleSave()}
          disabled={uploading}
        >
          {uploading ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Enregistrement…
            </>
          ) : (
            <>
              <i className="fa-solid fa-floppy-disk" />{" "}
              {files.length > 1
                ? `Enregistrer les ${files.length} vidéos`
                : "Enregistrer la vidéo"}
            </>
          )}
        </button>
        <p className="hint">
          Plusieurs vidéos possibles : elles sont publiées une par une, dans l'ordre, avec miniature
          automatique. Tu pourras renommer chaque titre directement dans le feed (icône crayon).
        </p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------
// Panneau Admin (design original : stats, onglets, cartes, listes)
// ------------------------------------------------------------------
type AdminTab = "upload" | "videos" | "users" | "warnings" | "messages" | "payments";

function AdminPanel({
  open,
  onClose,
  onExit,
  onOpenUpload,
  mediaUrls,
}: {
  open: boolean;
  onClose: () => void;
  onExit: () => void;
  onOpenUpload: () => void;
  mediaUrls: Record<string, { videoUrl?: string; thumbUrl?: string }> | undefined;
}) {
  const [tab, setTab] = useState<AdminTab>("upload");
  const [city, setCity] = useState(CITIES[0]);

  const stats = useQuery(api.admin.stats, open ? {} : "skip");
  const videos = useQuery(api.videos.listAll, open && tab === "videos" ? {} : "skip");
  const users = useQuery(api.admin.listUsers, open && tab === "users" ? {} : "skip");
  const posts = useQuery(api.admin.listForumPosts, open && tab === "messages" ? {} : "skip");

  // ---- Onglet Paiements : stats, filtres, commandes, transactions, avantages ----
  const [payStatus, setPayStatus] = useState("");
  const [payProduct, setPayProduct] = useState("");
  const [payUser, setPayUser] = useState("");
  const [payFrom, setPayFrom] = useState("");
  const [payTo, setPayTo] = useState("");
  const [payMin, setPayMin] = useState("");
  const [refundTarget, setRefundTarget] = useState<string | null>(null);

  const payFilters = {
    status: payStatus || undefined,
    productKey: payProduct || undefined,
    userId: payUser.trim() || undefined,
    from: payFrom ? new Date(`${payFrom}T00:00:00`).getTime() : undefined,
    to: payTo ? new Date(`${payTo}T23:59:59.999`).getTime() : undefined,
    minAmount:
      payMin.trim() !== "" && !Number.isNaN(Number(payMin))
        ? Math.round(Number(payMin) * 100)
        : undefined,
  };
  const payStats = useQuery(api.orders.adminPaymentStats, open && tab === "payments" ? {} : "skip");
  const payOrders = useQuery(
    api.orders.adminListOrders,
    open && tab === "payments" ? payFilters : "skip",
  );
  const payTxs = useQuery(
    api.orders.adminListTransactions,
    open && tab === "payments" ? {} : "skip",
  );
  const payEnts = useQuery(
    api.orders.adminListEntitlements,
    open && tab === "payments" ? {} : "skip",
  );
  const payProducts = useQuery(
    api.orders.adminListProducts,
    open && tab === "payments" ? {} : "skip",
  );
  const refundOrder = useAction(api.checkout.adminRefundOrder);

  const removeVideo = useMutation(api.videos.remove);
  const removePost = useMutation(api.forum.removePost);

  // Comme l'original : le panneau s'ouvre toujours sur l'onglet Upload.
  useEffect(() => {
    if (open) setTab("upload");
  }, [open]);

  if (!open) return null;

  const deleteVideo = async (id: Id<"videos">) => {
    try {
      await removeVideo({ id });
      toast.success("Vidéo supprimée");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Suppression impossible.");
    }
  };

  const deletePost = async (id: Id<"forumPosts">) => {
    try {
      await removePost({ id });
      toast.success("Message supprimé");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Suppression impossible.");
    }
  };

  // Remboursement en deux temps (pas de modale bloquante en iframe).
  const doRefund = async (orderCode: string) => {
    if (refundTarget !== orderCode) {
      setRefundTarget(orderCode);
      return;
    }
    setRefundTarget(null);
    try {
      const res = await refundOrder({ orderCode });
      if (res.ok) toast.success("Remboursement effectué — avantage révoqué.");
      else toast.error(res.error ?? "Remboursement impossible.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Remboursement impossible.");
    }
  };

  const payStatusColor = (s: string) =>
    s === "paid"
      ? "#4ade80"
      : s === "refunded"
        ? "#fbbf24"
        : s === "pending"
          ? "#fcd34d"
          : "#f87171";

  const payInput = {
    padding: "9px 10px",
    border: "1px solid #3f3f46",
    borderRadius: 10,
    background: "#0f0f11",
    color: "#fff",
    fontSize: 12,
  };

  const cityPosts = posts?.filter((p) => p.city === city) ?? [];

  return (
    <div className="admin-page show" role="dialog" aria-modal="true">
      <div className="admin-inner">
        <div className="admin-head">
          <div>
            <h1>
              <i className="fa-solid fa-shield-halved" style={{ color: "#f97316" }} /> Panneau Admin
            </h1>
            <p>Surveillance et gestion de Beubeuland</p>
          </div>
          <div style={{ display: "flex", gap: 7, alignItems: "center" }}>
            <button
              className="admin-close"
              type="button"
              style={{ background: "#7f1d1d", color: "#fecaca" }}
              onClick={onExit}
            >
              <i className="fa-solid fa-power-off" /> Quitter
            </button>
            <button className="admin-close" type="button" onClick={onClose}>
              <i className="fa-solid fa-arrow-left" /> Retour
            </button>
          </div>
        </div>

        <div className="admin-stats">
          <div className="admin-stat">
            <small>Vidéos</small>
            <strong>{stats?.videos ?? 0}</strong>
          </div>
          <div className="admin-stat">
            <small>Utilisateurs locaux</small>
            <strong>{stats?.localUsers ?? 0}</strong>
          </div>
          <div className="admin-stat">
            <small>Avertissements</small>
            <strong>{stats?.warnings ?? 0}</strong>
          </div>
        </div>

        <div className="admin-tabs">
          {([
            ["upload", "Upload"],
            ["videos", "Vidéos"],
            ["users", "Utilisateurs"],
            ["warnings", "Avertissements"],
            ["messages", "Messages"],
            ["payments", "Paiements"],
          ] as [AdminTab, string][]).map(([id, label]) => (
            <button
              key={id}
              className={"admin-tab" + (tab === id ? " active" : "")}
              type="button"
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="admin-card">
          {tab === "upload" && (
            <>
              <div className="admin-card-title">
                <i className="fa-solid fa-cloud-arrow-up" style={{ color: "#f97316" }} /> Ajouter une vidéo
              </div>
              <div style={{ padding: 16 }}>
                <p className="hint" style={{ margin: "0 0 15px" }}>
                  L'upload reste réservé à l'administrateur. « Ouvrir l'upload » enregistre la vidéo
                  sur la plateforme : elle apparaît aussitôt dans le feed avec sa miniature.
                </p>
                <button className="orange-btn" type="button" onClick={onOpenUpload}>
                  <i className="fa-solid fa-upload" /> Ouvrir l'upload
                </button>
              </div>
            </>
          )}

          {tab === "videos" && (
            <>
              <div className="admin-card-title">
                <i className="fa-solid fa-video" style={{ color: "#f97316" }} /> Vidéos de la plateforme ({
                  videos?.length ?? 0
                })
              </div>
              <div className="admin-list">
                {videos === undefined && <div className="admin-empty">Chargement…</div>}
                {videos?.length === 0 && (
                  <div className="admin-empty">Aucune vidéo enregistrée sur la plateforme</div>
                )}
                {videos?.map((v) => {
                  const url = mediaUrls?.[v._id]?.videoUrl;
                  return (
                    <div key={v._id} className="admin-row">
                      <div style={{ minWidth: 0 }}>
                        <div className="admin-row-title">{v.title || "Sans titre"}</div>
                        <div className="admin-row-sub">
                          @{v.authorName || "inconnu"} ·{" "}
                          {new Date(v.createdAt).toLocaleDateString("fr-FR")} · {v.status}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        {url && (
                          <button
                            className="admin-mini"
                            type="button"
                            onClick={() => window.open(url, "_blank", "noopener")}
                          >
                            <i className="fa-solid fa-play" /> Voir
                          </button>
                        )}
                        <button
                          className="admin-mini"
                          type="button"
                          style={{ background: "#7f1d1d", color: "#fecaca" }}
                          onClick={() => void deleteVideo(v._id)}
                        >
                          <i className="fa-solid fa-trash" /> Supprimer
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {tab === "users" && (
            <>
              <div className="admin-card-title">
                <i className="fa-solid fa-users" style={{ color: "#f97316" }} /> Utilisateurs
              </div>
              <div className="admin-list">
                {users === undefined && <div className="admin-empty">Chargement…</div>}
                {users?.length === 0 && <div className="admin-empty">Aucun utilisateur</div>}
                {users?.map((u) => (
                  <div key={u._id} className="admin-row">
                    <div style={{ minWidth: 0 }}>
                      <div className="admin-row-title">
                        {u.name || u.email || "Visiteur anonyme"}
                      </div>
                      <div className="admin-row-sub">
                        {u.isAnonymous ? "Session anonyme" : u.email || ""}
                      </div>
                    </div>
                    <span className="admin-mini">{u.premium ? "Premium" : "Actif"}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === "warnings" && (
            <>
              <div className="admin-card-title">
                <i className="fa-solid fa-triangle-exclamation" style={{ color: "#f97316" }} /> Avertissements
              </div>
              <div className="admin-list">
                <div className="admin-empty">Aucun avertissement</div>
              </div>
            </>
          )}

          {tab === "messages" && (
            <>
              <div className="admin-card-title">
                <i className="fa-solid fa-comments" style={{ color: "#f97316" }} /> Modération des messages
              </div>
              <div style={{ padding: 14 }}>
                <p className="hint" style={{ margin: "0 0 12px" }}>
                  Les messages du forum apparaissent ici en temps réel. Tu peux les supprimer de façon
                  modératrice.
                </p>
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  style={{
                    width: "100%",
                    padding: 11,
                    border: "1px solid #3f3f46",
                    borderRadius: 10,
                    background: "#0f0f11",
                    color: "#fff",
                  }}
                >
                  {CITIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="admin-list">
                {posts === undefined && <div className="admin-empty">Chargement…</div>}
                {cityPosts.length === 0 && posts !== undefined && (
                  <div className="admin-empty">Aucun message.</div>
                )}
                {cityPosts.map((p) => (
                  <div key={p._id} className="admin-row">
                    <div style={{ minWidth: 0 }}>
                      <div className="admin-row-title">{p.body}</div>
                      <div className="admin-row-sub">
                        {p.city} · {p.authorName} ·{" "}
                        {new Date(p.createdAt).toLocaleString("fr-FR")}
                      </div>
                    </div>
                    <button
                      className="admin-mini"
                      type="button"
                      style={{ background: "#7f1d1d", color: "#fecaca" }}
                      onClick={() => void deletePost(p._id)}
                    >
                      <i className="fa-solid fa-trash" /> Supprimer
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === "payments" && (
            <>
              <div className="admin-card-title">
                <i className="fa-solid fa-euro-sign" style={{ color: "#f97316" }} /> Paiements &
                commandes
              </div>

              {/* --- Statistiques --- */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
                  gap: 10,
                  padding: "0 14px 12px",
                }}
              >
                {(
                  [
                    [
                      "CA encaissé",
                      payStats ? `${(payStats.revenueCents / 100).toFixed(2)} €` : "—",
                    ],
                    [
                      "Remboursé",
                      payStats ? `${(payStats.refundedCents / 100).toFixed(2)} €` : "—",
                    ],
                    ["Paiements réussis", String(payStats?.paid ?? 0)],
                    ["En attente", String(payStats?.pending ?? 0)],
                    ["Échoués", String(payStats?.failed ?? 0)],
                    ["Annulés", String(payStats?.cancelled ?? 0)],
                    ["Remboursements", String(payStats?.refunded ?? 0)],
                    ["Commandes totales", String(payStats?.ordersTotal ?? 0)],
                    ["Transactions", String(payStats?.transactionsCount ?? 0)],
                    ["Avantages actifs", String(payStats?.activeEntitlements ?? 0)],
                    ["Utilisateurs avantagés", String(payStats?.entitledUsers ?? 0)],
                  ] as [string, string][]
                ).map(([label, value]) => (
                  <div
                    key={label}
                    style={{
                      background: "#0f0f11",
                      border: "1px solid #27272a",
                      borderRadius: 12,
                      padding: "10px 12px",
                    }}
                  >
                    <div
                      style={{
                        fontSize: 10,
                        color: "#71717a",
                        textTransform: "uppercase",
                        letterSpacing: 0.5,
                      }}
                    >
                      {label}
                    </div>
                    <div style={{ fontSize: 16, fontWeight: 800, color: "#fb923c", marginTop: 3 }}>
                      {value}
                    </div>
                  </div>
                ))}
              </div>

              <div className="hint" style={{ padding: "0 14px 12px" }}>
                Aucune commission n'est prélevée par la plateforme : le montant payé par l'client
                revient intégralement au compte marchand, moins les frais appliqués par le
                prestataire de paiement (Stripe : environ 1,5 % + 0,25 € par paiement carte en € —
                voir les tarifs Stripe en vigueur). Aucune donnée bancaire (PAN, CVV) n'est stockée.
              </div>

              {/* --- Filtres --- */}
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 8,
                  padding: "0 14px 12px",
                  alignItems: "center",
                }}
              >
                <select
                  value={payStatus}
                  onChange={(e) => setPayStatus(e.target.value)}
                  style={{ ...payInput, minWidth: 130 }}
                >
                  <option value="">Tous statuts</option>
                  <option value="pending">En attente</option>
                  <option value="paid">Payée</option>
                  <option value="failed">Échouée</option>
                  <option value="cancelled">Annulée</option>
                  <option value="refunded">Remboursée</option>
                </select>
                <select
                  value={payProduct}
                  onChange={(e) => setPayProduct(e.target.value)}
                  style={{ ...payInput, minWidth: 150 }}
                >
                  <option value="">Tous les produits</option>
                  {payProducts?.map((p) => (
                    <option key={p._id} value={p.key}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  value={payFrom}
                  onChange={(e) => setPayFrom(e.target.value)}
                  style={payInput}
                  aria-label="Du"
                />
                <input
                  type="date"
                  value={payTo}
                  onChange={(e) => setPayTo(e.target.value)}
                  style={payInput}
                  aria-label="Au"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Montant min (€)"
                  value={payMin}
                  onChange={(e) => setPayMin(e.target.value)}
                  style={{ ...payInput, width: 130 }}
                  aria-label="Montant minimum"
                />
                <input
                  type="text"
                  placeholder="Utilisateur (id)"
                  value={payUser}
                  onChange={(e) => setPayUser(e.target.value)}
                  style={{ ...payInput, width: 160 }}
                  aria-label="Utilisateur"
                />
                <button
                  className="admin-mini"
                  type="button"
                  onClick={() => {
                    setPayStatus("");
                    setPayProduct("");
                    setPayUser("");
                    setPayFrom("");
                    setPayTo("");
                    setPayMin("");
                  }}
                >
                  <i className="fa-solid fa-filter-circle-xmark" /> Réinit.
                </button>
              </div>

              {/* --- Commandes --- */}
              <div className="admin-list">
                {payOrders === undefined && <div className="admin-empty">Chargement…</div>}
                {payOrders?.length === 0 && (
                  <div className="admin-empty">Aucune commande pour ces filtres</div>
                )}
                {payOrders?.map((o) => (
                  <div key={o._id} className="admin-row">
                    <div style={{ minWidth: 0 }}>
                      <div className="admin-row-title">
                        {(o.amount / 100).toFixed(2)} {o.currency.toUpperCase()} · {o.productName}
                      </div>
                      <div className="admin-row-sub">
                        {o.orderCode} · {o.email ?? o.userId} ·
                        {new Date(o.createdAt).toLocaleString("fr-FR")}
                        {o.paidAt ? ` · payée le ${new Date(o.paidAt).toLocaleString("fr-FR")}` : ""}
                        {o.paymentReference ? ` · ${o.paymentReference}` : ""}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <span className="admin-mini" style={{ color: payStatusColor(o.status) }}>
                        {o.status}
                      </span>
                      {o.status === "paid" && (
                        <button
                          className="admin-mini"
                          type="button"
                          style={{ background: "#7f1d1d", color: "#fecaca" }}
                          onClick={() => void doRefund(o.orderCode)}
                        >
                          <i className="fa-solid fa-rotate-left" />{" "}
                          {refundTarget === o.orderCode ? "Confirmer ?" : "Rembourser"}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* --- Transactions --- */}
              <div className="admin-card-title" style={{ marginTop: 8 }}>
                <i className="fa-solid fa-receipt" style={{ color: "#f97316" }} /> Historique des
                transactions ({payTxs?.length ?? 0})
              </div>
              <div className="admin-list">
                {payTxs === undefined && <div className="admin-empty">Chargement…</div>}
                {payTxs?.length === 0 && (
                  <div className="admin-empty">Aucune transaction enregistrée</div>
                )}
                {payTxs?.map((t) => (
                  <div key={t._id} className="admin-row">
                    <div style={{ minWidth: 0 }}>
                      <div className="admin-row-title">
                        {(t.amount / 100).toFixed(2)} {t.currency.toUpperCase()} · {t.orderCode}
                      </div>
                      <div className="admin-row-sub" style={{ fontFamily: "monospace" }}>
                        {t.provider}:{t.providerTransactionId}
                        {t.refundReference ? ` · remb. ${t.refundReference}` : ""}
                      </div>
                      <div className="admin-row-sub">
                        {new Date(t.createdAt).toLocaleString("fr-FR")}
                        {t.refundedAt
                          ? ` · remboursée le ${new Date(t.refundedAt).toLocaleString("fr-FR")}`
                          : ""}
                      </div>
                    </div>
                    <span className="admin-mini" style={{ color: payStatusColor(t.status) }}>
                      {t.status}
                    </span>
                  </div>
                ))}
              </div>

              {/* --- Avantages obtenus --- */}
              <div className="admin-card-title" style={{ marginTop: 8 }}>
                <i className="fa-solid fa-key" style={{ color: "#f97316" }} /> Utilisateurs ayant
                obtenu un avantage ({payEnts?.length ?? 0})
              </div>
              <div className="admin-list">
                {payEnts === undefined && <div className="admin-empty">Chargement…</div>}
                {payEnts?.length === 0 && (
                  <div className="admin-empty">Aucun avantage accordé pour l'instant</div>
                )}
                {payEnts?.map((e) => (
                  <div key={e._id} className="admin-row">
                    <div style={{ minWidth: 0 }}>
                      <div className="admin-row-title">{e.userName}</div>
                      <div className="admin-row-sub">
                        {e.orderCode} · accordé le {new Date(e.grantedAt).toLocaleDateString("fr-FR")}
                        {e.status === "revoked" && e.revokedAt
                          ? ` · révoqué le ${new Date(e.revokedAt).toLocaleDateString("fr-FR")}`
                          : ` · expire le ${new Date(e.expiresAt).toLocaleDateString("fr-FR")}`}
                      </div>
                    </div>
                    <span
                      className="admin-mini"
                      style={{
                        color:
                          e.status === "active"
                            ? "#4ade80"
                            : e.status === "revoked"
                              ? "#f87171"
                              : "#fcd34d",
                      }}
                    >
                      {e.status}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------
// Page Modèles (original iframe page)
// ------------------------------------------------------------------
function ModelsPage({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="models-page show" role="dialog" aria-modal="true">
      <div className="models-head">
        <div>
          <h1>
            <i className="fa-solid fa-star" style={{ color: "#f97316" }} /> Modèles
          </h1>
          <p>Découvre les profils disponibles</p>
        </div>
        <button className="admin-close" type="button" onClick={onClose}>
          <i className="fa-solid fa-arrow-left" /> Retour
        </button>
      </div>

      {/* ---- Espace Snap Nudes ---- */}
      <div className="snap-card">
        <span className="snap-badge">👻 SNAP NUDES</span>
        <div className="snap-body">
          <h2>Le compte Snap Nude le plus chaud du moment 🔥</h2>
          <p>
            Je suis un homme et je nude <b>uniquement avec les femmes</b>. Rejoins-moi sur Snap pour
            le contenu exclusif.
          </p>
        </div>
        <a className="snap-btn" href={SNAP_URL} target="_blank" rel="noopener noreferrer">
          👻 Ouvrir le Snap
        </a>
      </div>

      <div className="models-frame-wrap">
        <iframe
          className="models-frame"
          src={MODELS_URL}
          title="Modèles Beubeuland"
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------
// Main page — original app shell
// ------------------------------------------------------------------
type Tab = "foryou" | "following";

export default function Landing() {
  // Invisible anonymous session (like the original Firebase signInAnonymously):
  // no account creation is asked of the visitor, it just lets the platform
  // remember Premium access and record payments.
  const { isLoading: authLoading, isAuthenticated, signIn } = useAuth();

  const published = useQuery(api.videos.listPublished);
  const mediaUrls = useQuery(api.videos.getMediaUrls);
  const premium = useQuery(api.payments.myPremium);
  const isPremium = premium === true;

  const [ageOk, setAgeOk] = useState(false);
  const [tab, setTab] = useState<Tab>("foryou");
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [forumOpen, setForumOpen] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [devOpen, setDevOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [devCode, setDevCode] = useState("");
  const verifyAdminCode = useMutation(api.admin.verifyAdminCode);
  const exitAdmin = useMutation(api.admin.exitAdmin);
  const isAdmin = useQuery(api.admin.isAdmin, { }) === true;
  const [feedEl, setFeedEl] = useState<HTMLDivElement | null>(null);

  // ---- Pop-ups d'urgence (4× toutes les 10 s) puis bandeau discret ----
  const [popupVisible, setPopupVisible] = useState(false);
  const [popupSequenceDone, setPopupSequenceDone] = useState(false);
  const [showBanner, setShowBanner] = useState(false);
  const promoActive = isPremium;

  useEffect(() => {
    if (promoActive || popupSequenceDone) return;
    let shown = 0;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const run = () => {
      shown += 1;
      setPopupVisible(true);
      // Le pop-up se referme seul après 8 s s'il n'a pas été traité,
      // pour pouvoir réapparaître au prochain tour (30 s plus tard).
      timers.push(setTimeout(() => setPopupVisible(false), 8_000));
      if (shown >= POPUP_MAX_SHOWS) {
        // Les 4 pop-ups sont passés → bascule sur le bandeau discret.
        timers.push(
          setTimeout(() => {
            setPopupVisible(false);
            setPopupSequenceDone(true);
          }, 9_000),
        );
      } else {
        timers.push(setTimeout(run, POPUP_INTERVAL_MS));
      }
    };
    timers.push(setTimeout(run, POPUP_INTERVAL_MS));
    return () => timers.forEach(clearTimeout);
  }, [promoActive, popupSequenceDone]);

  useEffect(() => {
    setShowBanner(!promoActive && popupSequenceDone);
    if (promoActive) setPopupVisible(false);
  }, [promoActive, popupSequenceDone]);

  const handlePopupAction = () => {
    setPopupVisible(false);
    setPopupSequenceDone(true);
    setPaywallOpen(true);
  };

  const handlePopupDismiss = () => {
    setPopupVisible(false);
  };

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      void signIn("anonymous").catch(() => {});
    }
  }, [authLoading, isAuthenticated, signIn]);

  // Retour de Stripe Checkout (lien de paiement) : ?session_id=... → vérifier
  // le paiement côté serveur et activer Premium automatiquement.
  const verifyCheckoutSession = useAction(api.stripe.verifyCheckoutSession);
  useEffect(() => {
    if (authLoading || !isAuthenticated) return;
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("session_id");
    if (!sessionId || verifiedSessions.has(sessionId)) return;

    let cancelled = false;
    const verify = async (attempt: number) => {
      try {
        const res = await verifyCheckoutSession({ sessionId });
        if (cancelled) return;
        if (res.ok) {
          verifiedSessions.add(sessionId);
          const p = new URLSearchParams(window.location.search);
          p.delete("session_id");
          const qs = p.toString();
          window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
          toast.success("Paiement confirmé ! Premium activé 🎉");
          return;
        }
        // Le paiement n'est pas encore visible côté Stripe : on réessaie.
        if (attempt < 6) {
          setTimeout(() => void verify(attempt + 1), 4000);
        } else {
          toast.error("Paiement pas encore confirmé. Recharge la page dans un instant.");
        }
      } catch {
        if (!cancelled) toast.error("Vérification du paiement impossible. Recharge la page.");
      }
    };
    void verify(0);
    return () => {
      cancelled = true;
    };
  }, [authLoading, isAuthenticated, verifyCheckoutSession]);

  const feedVideos = useMemo<FeedVideo[]>(() => {
    if (!published) return [];
    return published.map((v) => ({
      key: v._id,
      title: v.title,
      authorName: v.authorName ?? "beubeuland",
      caption: v.title,
      sound: v.sound ?? "son original — beubeuland",
      videoUrl: mediaUrls?.[v._id]?.videoUrl,
      createdLabel: new Date(v.createdAt).toLocaleDateString("fr-FR"),
    }));
  }, [published, mediaUrls]);

  const visibleVideos = useMemo(() => {
    if (tab === "following") {
      const following = readMap(FOLLOWING_KEY);
      return feedVideos.filter((v) => following[v.authorName]);
    }
    return feedVideos;
  }, [feedVideos, tab]);

  const openPaywall = () => setPaywallOpen(true);

  // Ferme automatiquement le paywall dès que l'accès Premium est actif
  // (paiement confirmé via le lien Stripe).
  useEffect(() => {
    if (isPremium) setPaywallOpen(false);
  }, [isPremium]);

  const checkDev = async () => {
    if (devCode.trim() !== DEV_CODE) {
      toast.error("Code incorrect");
      return;
    }
    try {
      await verifyAdminCode({ code: devCode.trim() });
      toast.success("Mode admin activé");
      setDevOpen(false);
      setDevCode("");
      setAdminOpen(true); // ouvre le panneau admin (onglet Upload par défaut, comme l'original)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Code incorrect");
    }
  };

  // Comme l'original : le bouton D ouvre le panneau si le mode admin est
  // déjà actif, sinon il demande le code développeur.
  const openAdmin = () => {
    if (isAdmin) {
      setAdminOpen(true);
    } else {
      setDevCode("");
      setDevOpen(true);
    }
  };

  const quitAdmin = async () => {
    try {
      await exitAdmin({});
    } catch {
      /* la session expire d'elle-même si la requête échoue */
    }
    setAdminOpen(false);
    toast.success("Mode admin désactivé");
  };

  return (
    <div className="beubeu-app">
      {/* ---- Avertissement contenu adulte (original age gate) ---- */}
      {!ageOk && (
        <div className="age-gate" role="dialog" aria-modal="true">
          <div className="age-card">
            <div className="warning-icon">
              <i className="fa-solid fa-triangle-exclamation" />
            </div>
            <h1>Avertissement contenu adulte</h1>
            <p>
              Cette plateforme peut contenir du contenu réservé aux adultes. L'accès est strictement
              réservé aux personnes âgées d'au moins 18 ans.
            </p>
            <button className="orange-btn" type="button" onClick={() => setAgeOk(true)}>
              <i className="fa-solid fa-check" /> J'ai 18 ans ou plus
            </button>
            <button className="age-leave" type="button" onClick={() => (window.location.href = "https://www.google.com")}>
              Je n'ai pas 18 ans
            </button>
            <div className="legal">
              En continuant, tu confirmes avoir l'âge légal requis dans ton pays.
            </div>
          </div>
        </div>
      )}

      {/* ---- Barre du haut (originale) ---- */}
      <header className="topbar">
        <div className="brand">
          beubeu<span className="brand-badge">land</span>
        </div>
        <div className="top-actions">
          <button className="top-btn" type="button" onClick={() => setModelsOpen(true)}>
            <i className="fa-solid fa-star" /> Modèles
          </button>
          {isPremium && (
            <button className="top-btn" type="button" onClick={() => setForumOpen(true)}>
              <i className="fa-solid fa-comments" /> Forum
            </button>
          )}
          <button className="top-btn" type="button" onClick={() => window.open(TELEGRAM_URL, "_blank", "noopener")}>
            <i className="fa-brands fa-telegram" /> Telegram
          </button>
        </div>
      </header>

      {/* ---- Onglets « Pour toi / Abonnements » (comme TikTok) ---- */}
      <nav className="tabs" aria-label="Fil d'actualité">
        <button
          className={"tab" + (tab === "foryou" ? " active" : "")}
          type="button"
          onClick={() => setTab("foryou")}
        >
          Pour toi
        </button>
        <button
          className={"tab" + (tab === "following" ? " active" : "")}
          type="button"
          onClick={() => setTab("following")}
        >
          Abonnements
        </button>
      </nav>

      {/* ---- Fil TikTok ---- */}
      <main
        className="feed"
        ref={(el) => {
          setFeedEl(el as HTMLDivElement | null);
        }}
      >
        {feedVideos.length === 0 && (
          <div style={{ padding: "40px 20px", textAlign: "center", color: "#a1a1aa" }}>
            {published === undefined ? (
              <Loader2 className="mx-auto size-6 animate-spin" />
            ) : (
              <>Aucune vidéo disponible pour le moment.</>
            )}
          </div>
        )}

        {tab === "following" && visibleVideos.length === 0 && feedVideos.length > 0 && (
          <div style={{ padding: "40px 20px", textAlign: "center", color: "#71717a" }}>
            <i
              className="fa-solid fa-user-plus"
              style={{ fontSize: 30, color: "#3f3f46", marginBottom: 12, display: "block" }}
            />
            Aucun abonnement pour l'instant.
            <br />
            <small>Appuie sur le bouton + d'un créateur pour le suivre.</small>
          </div>
        )}

        {visibleVideos.map((video, index) => (
          <Slide
            key={video.key}
            video={video}
            index={index}
            locked={!isPremium && index >= FREE_LIMIT}
            feedEl={feedEl}
            onUnlockClick={openPaywall}
          />
        ))}

        {/* Fin de fil : carte de replay type TikTok */}
        {tab === "foryou" && feedVideos.length > 0 && (
          <article className="slide end-card">
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                height: "100%",
                gap: 14,
                textAlign: "center",
                padding: 30,
              }}
            >
              <i className="fa-solid fa-heart" style={{ fontSize: 44, color: "#fe2c55" }} />
              <h2 style={{ margin: 0, fontSize: 18 }}>Tu es à jour !</h2>
              <p style={{ margin: 0, color: "#a1a1aa", fontSize: 13, lineHeight: 1.5 }}>
                Toutes les vidéos ont été visionnées.
                <br />
                Reviens plus tard ou regarde-les à nouveau.
              </p>
              <button
                className="orange-btn"
                type="button"
                style={{ width: "auto", padding: "11px 18px" }}
                onClick={() => feedEl?.scrollTo({ top: 0, behavior: "smooth" })}
              >
                <i className="fa-solid fa-rotate-left" /> Revoir depuis le début
              </button>
            </div>
          </article>
        )}
      </main>

      {/* ---- Bouton développeur (original « D ») ---- */}
      <button id="devBtn" type="button" title="Mode développeur" onClick={openAdmin}>
        D
      </button>

      {/* ---- Accès admin (code développeur) ---- */}
      {devOpen && (
        <div className="modal show" role="dialog" aria-modal="true">
          <div className="modal-box" style={{ maxWidth: 340, textAlign: "center" }}>
            <div className="modal-head">
              <h2>
                <i className="fa-solid fa-lock" style={{ color: "#f97316" }} /> Accès admin
              </h2>
              <button className="x" onClick={() => setDevOpen(false)}>
                <i className="fa-solid fa-xmark" />
              </button>
            </div>
            <p className="hint" style={{ marginTop: 0 }}>
              Entre le code développeur pour afficher l'outil d'upload.
            </p>
            <input
              type="password"
              placeholder="Code d'accès"
              autoComplete="off"
              value={devCode}
              onChange={(e) => setDevCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void checkDev();
              }}
            />
            <button className="orange-btn" style={{ marginTop: 14 }} type="button" onClick={() => void checkDev()}>
              Valider
            </button>
          </div>
        </div>
      )}

      {/* ---- Outil d'upload admin ---- */}
      <UploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} onUploaded={() => {}} />

      {/* ---- Panneau admin (design original) ---- */}
      <AdminPanel
        open={adminOpen}
        onClose={() => setAdminOpen(false)}
        onExit={() => void quitAdmin()}
        onOpenUpload={() => setUploadOpen(true)}
        mediaUrls={mediaUrls}
      />

      {/* ---- Forum Premium ---- */}
      <ForumModal open={forumOpen} onClose={() => setForumOpen(false)} />

      {/* ---- Page Modèles ---- */}
      <ModelsPage open={modelsOpen} onClose={() => setModelsOpen(false)} />

      {/* ---- Paywall + paiement Stripe (original design) ---- */}
      <Paywall open={paywallOpen} onClose={() => setPaywallOpen(false)} />

      {/* ---- Pop-ups d'urgence 3 € / 2 mois (4× puis bandeau discret) ---- */}
      {popupVisible && !isPremium && (
        <div className="promo-popup" role="alert">
          <div className="promo-flash">🔥 OFFRE FLASH</div>
          <button className="promo-x" aria-label="Fermer" onClick={handlePopupDismiss}>
            ✕
          </button>
          <h3>3 € pour 2 mois ⏰</h3>
          <p className="promo-msg">
            Accès complet à Beubeuland : toutes les vidéos sans flou, le forum des plans cul dans
            toute la Belgique, le Telegram privé et le contenu exclusif des modèles.
          </p>
          <button className="orange-btn promo-cta" type="button" onClick={handlePopupAction}>
            💳 En profiter maintenant
          </button>
          <button className="close" type="button" onClick={handlePopupDismiss}>
            Plus tard
          </button>
        </div>
      )}
      {showBanner && !isPremium && (
        <button
          type="button"
          className="promo-banner"
          onClick={() => {
            setShowBanner(false);
            setPaywallOpen(true);
          }}
        >
          <span className="promo-banner-dot" /> Accès complet 3 € pour 2 mois — offre limitée
          <span className="promo-banner-arrow">→</span>
        </button>
      )}
    </div>
  );
}
